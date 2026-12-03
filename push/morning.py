"""Щоранку о 7:00 за Києвом надсилає на iPhone сповіщення FITLY з погодою.
Запускається GitHub Actions. Секрети: VAPID_PRIVATE, PUSH_SUBSCRIPTION (JSON від програми)."""
import json, os, sys, urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo
from pywebpush import webpush, WebPushException

now = datetime.now(ZoneInfo("Europe/Kyiv"))
if os.environ.get("FORCE") != "1" and now.hour != 7:
    print("Зараз у Києві", now.strftime("%H:%M"), "— не 7-ма, пропускаю")
    sys.exit(0)

subs_raw = os.environ.get("PUSH_SUBSCRIPTION", "").strip()
if not subs_raw:
    print("Немає PUSH_SUBSCRIPTION — сповіщення ще не увімкнені в програмі")
    sys.exit(0)
subs = json.loads(subs_raw)
subs = subs if isinstance(subs, list) else [subs]

CODES = {0: "ясно", 1: "переважно ясно", 2: "мінлива хмарність", 3: "хмарно", 45: "туман", 48: "туман", 51: "мряка", 53: "мряка",
         55: "мряка", 61: "невеликий дощ", 63: "дощ", 65: "сильний дощ", 71: "невеликий сніг", 73: "сніг", 75: "сильний сніг",
         80: "злива", 81: "злива", 82: "злива", 85: "снігопад", 86: "снігопад", 95: "гроза"}
w = json.load(urllib.request.urlopen(
    "https://api.open-meteo.com/v1/forecast?latitude=49.84&longitude=24.03&daily=temperature_2m_max,temperature_2m_min,"
    "precipitation_probability_max,weather_code&timezone=Europe%2FKyiv&forecast_days=1", timeout=30))["daily"]
weather = (f"{round(w['temperature_2m_min'][0])}…{round(w['temperature_2m_max'][0])}°, "
           f"{CODES.get(w['weather_code'][0], '')}, опади {w['precipitation_probability_max'][0]}%")

payload = json.dumps({"title": "Доброго ранку! Що вдягнути сьогодні?",
                      "body": f"Львів: {weather}. Макс уже готовий підібрати 3 outfits.",
                      "url": "./?morning=1"}, ensure_ascii=False)
ok = 0
for s in subs:
    try:
        webpush(subscription_info=s, data=payload, vapid_private_key=os.environ["VAPID_PRIVATE"],
                vapid_claims={"sub": "mailto:fitly-app@users.noreply.github.com"}, ttl=3600)
        ok += 1
    except WebPushException as e:
        print("Не надіслалось:", e)
print(f"Надіслано {ok} з {len(subs)}")
