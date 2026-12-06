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
LITE = "claude-sonnet-5-5"  # щоденна перевірка ціни — простіша задача, удвічі дешевша модель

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


def ask_json(prompt, tools, model=MODEL):
    messages = [{"role": "user", "content": prompt}]
    for _ in range(4):
        msg = client.beta.messages.create(
            model=model, max_tokens=16000, messages=messages,
            output_config={"effort": "low"}, tools=tools,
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
    return json.loads(text[a:b + 1])


def check(url):
    """Макс відкриває сторінку товару й повертає ціну, наявність і розміри."""
    r = ask_json(f"""Сторінка товару: {url}
Відкрий її (web_fetch) і визнач поточну ціну (зі знижкою, якщо є) і наявність. Якщо можна — які розміри є в наявності.
Поверни ТІЛЬКИ JSON: {{"name": "...", "price": число або null, "old_price": число або null, "currency": "грн/€/$…",
 "in_stock": true|false|null, "sizes": "які розміри є, коротко"}}""",
                 [{"type": "web_fetch_20260209", "name": "web_fetch", "max_uses": 5, "max_content_tokens": 6000}], LITE)
    r["price"] = to_num(r.get("price"))
    return r


def alternatives(w, price):
    """Раз на тиждень: та сама річ в інших магазинах і схожі альтернативи — дешевше."""
    r = ask_json(f"""Річ, яку я хочу: «{w.get('name') or ''}»{', бренд ' + w['brand'] if w.get('brand') else ''}. Сторінка: {w['url']}. Поточна ціна там: {price or '?'} {w.get('currency') or ''}.
Мої розміри/примітки: {w.get('sizes') or ''} {w.get('fitNote') or ''}
Знайди в інтернеті (магазини, що доставляють в Україну; ціни в гривнях):
1) ТУ САМУ модель (той самий бренд, модель, колір) в ІНШИХ магазинах — особливо дешевше. Можна й вживану/нову на OLX чи Vinted, але познач це.
2) 3-5 СХОЖИХ альтернатив (схожий вигляд, крій, матеріал і стиль), бажано дешевших, від інших брендів.
Для кожного варіанта відкрий сторінку товару (web_fetch) і перевір ціну та наявність розміру. Лише справжні посилання на сторінки товарів.
Поверни ТІЛЬКИ JSON: {{"same": [{{"store": "...", "price": число, "currency": "грн", "url": "https://...", "in_stock": true|false|null, "my_size": true|false|null, "used": true|false, "note": "коротко"}}],
 "similar": [{{"name": "...", "store": "...", "price": число, "currency": "грн", "url": "https://...", "my_size": true|false|null, "why": "1 речення"}}],
 "advice": "1-2 речення: що вигідніше брати"}}""",
                 [{"type": "web_search_20260209", "name": "web_search", "max_uses": 12},
                  {"type": "web_fetch_20260209", "name": "web_fetch", "max_uses": 6, "max_content_tokens": 5000}])
    for x in (r.get("same") or []) + (r.get("similar") or []):
        x["price"] = to_num(x.get("price"))
    return {"date": TODAY, "same": r.get("same") or [], "similar": r.get("similar") or [], "advice": r.get("advice") or ""}


def best(alts):
    c = [dict(x, kind="та сама") for x in alts.get("same") or []] + [dict(x, kind="схожа") for x in alts.get("similar") or []]
    c = [x for x in c if x.get("price") and x.get("my_size") is not False and x.get("in_stock") is not False]
    return min(c, key=lambda x: x["price"]) if c else None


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
WEEK_AGO = (datetime.now(ZoneInfo("Europe/Kyiv")) - timedelta(days=7, hours=4)).strftime("%Y-%m-%d")
for row in all_rows:
    items = row["data"] or []
    results, altres, news = {}, {}, []
    for w in items:
        if not w.get("url"):
            continue
        key = w.get("id") or w["url"]
        name = w.get("name") or "річ"
        price = (w.get("history") or [{}])[-1].get("price")
        if w.get("lastCheck") != TODAY:
            try:
                r = check(w["url"])
                results[key] = r
                name = w.get("name") or r.get("name") or name
                if r["price"] and price and r["price"] < price:
                    news.append(f"{name}: {price:g} → {r['price']:g} {w.get('currency') or r.get('currency') or ''} (−{round((1 - r['price'] / price) * 100)}%)")
                if w.get("inStock") is False and r.get("in_stock"):
                    news.append(f"{name}: знову в наявності")
                price = r["price"] or price
            except Exception as e:  # одна річ не відкрилась — інші перевіряємо далі
                print("Не вдалось:", name, "-", e)
            time.sleep(2)
        if (w.get("altCheck") or "") <= WEEK_AGO:
            try:
                alts = alternatives(w, price)
                altres[key] = alts
                b, old = best(alts), best(w.get("alts") or {})
                if b and price and b["price"] < price and (not old or b["price"] < old["price"]):
                    news.append(f"{name}: {'та сама' if b['kind'] == 'та сама' else 'схожа'} за {b['price']:g} грн у {b.get('store') or 'іншому магазині'} (−{round((1 - b['price'] / price) * 100)}%)")
            except Exception as e:
                print("Пошук дешевшого не вдався:", name, "-", e)
            time.sleep(2)
    if not results and not altres:
        print("Нема що перевіряти сьогодні")
        continue

    # Перечитуємо свіжий список (раптом щось змінилось у програмі) і вписуємо лише результати перевірки
    fresh = next((x for x in rows() if x["user_id"] == row["user_id"]), row)
    data = fresh["data"] or []
    for w in data:
        key = w.get("id") or w.get("url")
        r = results.get(key)
        if r:
            if r["price"]:
                w["history"] = ((w.get("history") or []) + [{"date": TODAY, "price": r["price"]}])[-30:]
            w["inStock"] = r.get("in_stock")
            w["sizes"] = r.get("sizes") or w.get("sizes")
            w["lastCheck"] = TODAY
        if key in altres:
            w["alts"] = altres[key]
            w["altCheck"] = TODAY
            w.pop("altBusy", None)
    sb("PATCH", "records?user_id=eq." + urllib.parse.quote(row["user_id"]) + "&store=eq.kv&key=eq.wishlist",
       {"data": data, "updated_at": int(time.time() * 1000)}, {"Prefer": "return=minimal"})
    print(f"Ціни: {len(results)}, пошук дешевшого: {len(altres)} з {len(items)}; новин: {len(news)}")
    if news:
        push("Бажане подешевшало 🔥" if len(news) == 1 else f"Бажане: {len(news)} новини", "\n".join(news))
