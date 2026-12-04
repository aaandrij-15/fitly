"""Щодня перевіряє «Бажане» FITLY навіть коли програма закрита: ціна, знижка, наявність.
Подешевшало або з'явилось у наявності — надсилає сповіщення на iPhone.
Запускається GitHub Actions. Секрети: ANTHROPIC_API_KEY, SUPABASE_SERVICE_KEY, VAPID_PRIVATE, PUSH_SUBSCRIPTION.
Список бажаного читає з хмари (Supabase, таблиця records, запис kv|wishlist) і записує туди оновлені ціни —
програма підтягне їх сама й того дня вже не перевірятиме повторно."""
import json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import anthropic
from pywebpush import webpush, WebPushException

SUPABASE_URL = "https://tftsahffvjopffvgnsbz.supabase.co"
MODEL = "claude-opus-5-5"

KEY = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
if not KEY or not os.environ.get("ANTHROPIC_API_KEY", "").strip():
    print("Немає SUPABASE_SERVICE_KEY або ANTHROPIC_API_KEY у секретах — пропускаю")
    sys.exit(0)

# Такий самий «день», як у програмі: починається о 4:00 за Києвом
TODAY = (datetime.now(ZoneInfo("Europe/Kyiv")) - timedelta(hours=4)).strftime("%Y-%m-%d")


def sb(method, path, body=None, extra=None):
    headers = {"apikey": KEY, "Content-Type": "application/json"}
    if KEY.startswith("eyJ"):  # старий service_role JWT
        headers["Authorization"] = "Bearer " + KEY
    headers.update(extra or {})
    req = urllib.request.Request(SUPABASE_URL + "/rest/v1/" + path, method=method, headers=headers,
                                 data=json.dumps(body).encode() if body is not None else None)
    try:
        raw = urllib.request.urlopen(req, timeout=60).read()
    except urllib.error.HTTPError as e:
        kind = "sb_secret" if KEY.startswith("sb_secret") else "sb_publishable" if KEY.startswith("sb_publishable") else "JWT" if KEY.startswith("eyJ") else "невідомий формат"
        print(f"Supabase відповів {e.code} (тип ключа: {kind}): {e.read().decode(errors='replace')[:300]}")
        raise
    return json.loads(raw) if raw else None


def rows():
    return sb("GET", "records?store=eq.kv&key=eq.wishlist&deleted=eq.false&select=user_id,data,updated_at")


client = anthropic.Anthropic()


def to_num(v):
    if isinstance(v, (int, float)):
        return float(v)
    s = re.sub(r"[^\d.,]", "", str(v or "")).replace(",", ".")
    try:
        return float(s) if s else None
    except ValueError:
        return None


def check(url):
    """Макс відкриває сторінку товару й повертає ціну, наявність і розміри."""
    messages = [{"role": "user", "content": f"""Сторінка товару: {url}
Відкрий її (web_fetch) і визнач поточну ціну (зі знижкою, якщо є) і наявність. Якщо можна — які розміри є в наявності.
Поверни ТІЛЬКИ JSON: {{"name": "...", "price": число або null, "old_price": число або null, "currency": "грн/€/$…",
 "in_stock": true|false|null, "sizes": "які розміри є, коротко"}}"""}]
    for _ in range(4):
        msg = client.beta.messages.create(
            model=MODEL, max_tokens=16000, messages=messages,
            output_config={"effort": "low"},
            tools=[{"type": "web_fetch_20260209", "name": "web_fetch", "max_uses": 3}],
            betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        )
        if msg.stop_reason != "pause_turn":
            break
        messages.append({"role": "assistant", "content": msg.content})
    if msg.stop_reason == "refusal":
        raise RuntimeError("відмова")
    text = "".join(b.text for b in msg.content if b.type == "text")
    a, b = text.find("{"), text.rfind("}")
    if a < 0 or b < a:
        raise RuntimeError("незрозуміла відповідь")
    r = json.loads(text[a:b + 1])
    r["price"] = to_num(r.get("price"))
    return r


def push(title, body):
    subs_raw = os.environ.get("PUSH_SUBSCRIPTION", "").strip()
    if not subs_raw or not os.environ.get("VAPID_PRIVATE"):
        print("Сповіщення не налаштовані — лише записую ціни")
        return
    subs = json.loads(subs_raw)
    payload = json.dumps({"title": title, "body": body, "url": "./?tab=wish"}, ensure_ascii=False)
    for s in subs if isinstance(subs, list) else [subs]:
        try:
            webpush(subscription_info=s, data=payload, vapid_private_key=os.environ["VAPID_PRIVATE"],
                    vapid_claims={"sub": "mailto:fitly-app@users.noreply.github.com"}, ttl=6 * 3600)
        except WebPushException as e:
            print("Не надіслалось:", e)


all_rows = rows() or []
print(f"Списків «Бажане» в хмарі: {len(all_rows)}; речей: {sum(len(r['data'] or []) for r in all_rows)}")
for row in all_rows:
    items = row["data"] or []
    results, news = {}, []
    for w in items:
        if w.get("lastCheck") == TODAY or not w.get("url"):
            continue
        try:
            r = check(w["url"])
        except Exception as e:  # одна річ не відкрилась — інші перевіряємо далі
            print("Не вдалось:", w.get("name") or w["url"], "-", e)
            continue
        results[w.get("id") or w["url"]] = r
        name = w.get("name") or r.get("name") or "річ"
        prev = (w.get("history") or [{}])[-1].get("price")
        if r["price"] and prev and r["price"] < prev:
            news.append(f"{name}: {prev:g} → {r['price']:g} {w.get('currency') or r.get('currency') or ''} (−{round((1 - r['price'] / prev) * 100)}%)")
        if w.get("inStock") is False and r.get("in_stock"):
            news.append(f"{name}: знову в наявності")
        time.sleep(2)
    if not results:
        print("Нема що перевіряти сьогодні")
        continue

    # Перечитуємо свіжий список (раптом щось змінилось у програмі) і вписуємо лише результати перевірки
    fresh = next((x for x in rows() if x["user_id"] == row["user_id"]), row)
    data = fresh["data"] or []
    for w in data:
        r = results.get(w.get("id") or w.get("url"))
        if not r:
            continue
        if r["price"]:
            w["history"] = ((w.get("history") or []) + [{"date": TODAY, "price": r["price"]}])[-30:]
        w["inStock"] = r.get("in_stock")
        w["sizes"] = r.get("sizes") or w.get("sizes")
        w["lastCheck"] = TODAY
    sb("PATCH", "records?user_id=eq." + urllib.parse.quote(row["user_id"]) + "&store=eq.kv&key=eq.wishlist",
       {"data": data, "updated_at": int(time.time() * 1000)}, {"Prefer": "return=minimal"})
    print(f"Перевірено {len(results)} з {len(items)}; новин: {len(news)}")
    if news:
        push("Бажане подешевшало 🔥" if len(news) == 1 else f"Бажане: {len(news)} новини", "\n".join(news))
