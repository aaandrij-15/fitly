"""Діагностика пошуку FITLY: один справжній пошук речі, як у програмі, і що саме заважає (ліміти, помилки пошуку).
Ключ не друкується — лише ліміти, помилки й короткий підсумок. Запуск вручну: gh workflow run diag.yml"""
import json
import anthropic

client = anthropic.Anthropic()
MODEL = "claude-opus-5-5"


def limits(h):
    keys = [k for k in h.keys() if k.lower().startswith("anthropic-ratelimit") or k.lower() == "retry-after"]
    return {k: h.get(k) for k in sorted(keys)}


prompt = ("Знайди мені в інтернеті: сірі джинси baggy з довжиною L34 або більше, щоб лягали на кросівки. "
          "Дай 3 варіанти з цінами й посиланнями на конкретні товари в магазинах, що доставляють в Україну.")
tools = [
    {"type": "web_search_20260209", "name": "web_search", "max_uses": 12},
    {"type": "web_fetch_20260209", "name": "web_fetch", "max_uses": 6, "max_content_tokens": 5000},
]
RULE = ("ЯК ШУКАТИ В ІНТЕРНЕТІ (економно й результативно): спершу 2-4 точні пошукові запити (модель + колір + розмір/довжина + магазин), потім відкривай (web_fetch) ЛИШЕ сторінки конкретних товарів, а не категорій чи пошуку магазину. "
        "Якщо сторінка магазину не відкрилась (url_not_accessible — так буває з Rozetka, Intertop, MD Fashion), більше не відкривай цей магазин — бери ціну й назву з результатів пошуку і чесно познач «наявність розміру перевір на сайті». Не повторюй ті самі запити. Коли вже є 3-5 добрих варіантів — зупиняйся й відповідай.")
messages = [{"role": "user", "content": prompt}]
for step in range(4):
    try:
        raw = client.beta.messages.with_raw_response.create(
            model=MODEL, max_tokens=16000, system=RULE, messages=messages, tools=tools,
            output_config={"effort": "low"},
            betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        )
    except anthropic.APIStatusError as e:
        print("HTTP", e.status_code, "|", str(e.message)[:400])
        print("ЛІМІТИ:", json.dumps(limits(e.response.headers), ensure_ascii=False))
        break
    msg = raw.parse()
    print(f"КРОК {step + 1}: stop_reason={msg.stop_reason} usage={msg.usage.model_dump_json(exclude_none=True)[:400]}")
    print("ЛІМІТИ:", json.dumps(limits(raw.headers), ensure_ascii=False))
    for b in msg.content:
        if b.type in ("web_search_tool_result", "web_fetch_tool_result"):
            c = b.content
            if isinstance(c, list):
                print(f"  {b.type}: {len(c)} результатів")
            else:
                d = c.model_dump() if hasattr(c, "model_dump") else c
                err = d.get("error_code") if isinstance(d, dict) else None
                print(f"  {b.type}: {'ПОМИЛКА ' + str(err) if err else 'ok'}")
        elif b.type == "server_tool_use":
            print("  виклик:", b.name, json.dumps(b.input, ensure_ascii=False)[:150])
    text = "".join(b.text for b in msg.content if b.type == "text")
    if msg.stop_reason != "pause_turn":
        print("ВІДПОВІДЬ (початок):", text[:700].replace("\n", " "))
        break
    messages.append({"role": "assistant", "content": msg.content})
