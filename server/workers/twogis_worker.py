#!/usr/bin/env python3
"""
Isolated 2GIS headless worker for LeadHunter.
Compatible with parser-2gis-new / parser-2gis (LGPL-3.0 License).
Only runs when parser_2gis and Chromium are installed on the host.
"""
import argparse
import json
import os
import sys
import tempfile
from datetime import datetime, timezone


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--city", required=True)
    ap.add_argument("--query", required=True)
    ap.add_argument("--limit", type=int, default=30)
    args = ap.parse_args()

    try:
        from parser_2gis.cli import cli_app  # type: ignore
        from parser_2gis.config import Configuration  # type: ignore
    except ImportError as exc:
        sys.stderr.write(f"parser_2gis not installed: {exc}\n")
        return 2

    with tempfile.TemporaryDirectory() as tmpdir:
        out_path = os.path.join(tmpdir, "out.json")
        from urllib.parse import quote
        search_url = f"https://2gis.ru/search/{quote(f'{args.query} {args.city}')}"
        cfg = Configuration.load_config()
        cfg.chrome.headless = True
        cfg.chrome.disable_images = True
        cfg.parser.max_records = max(1, args.limit)
        cli_app([search_url], out_path, "json", cfg)

        if not os.path.exists(out_path):
            print("[]")
            return 0

        with open(out_path, "r", encoding="utf-8") as f:
            raw = json.load(f)

        now = datetime.now(timezone.utc).isoformat()
        leads = []
        for item in raw[: args.limit]:
            name = (item.get("Название") or item.get("name") or "").strip()
            if not name:
                continue
            phone = item.get("Телефон 1") or item.get("phone") or None
            email = item.get("E-mail 1") or item.get("email") or None
            website = item.get("Веб-сайт 1") or item.get("website") or None
            address = item.get("Адрес") or item.get("address") or None
            prov = {"name": "2gis"}
            if address:
                prov["address"] = "2gis"
            if phone:
                prov["phone"] = "2gis"
            if email:
                prov["email"] = "2gis"
            if website:
                prov["website"] = "2gis"
            leads.append({
                "source": "2gis",
                "source_record_id": str(item.get("2GIS URL") or name),
                "source_url": item.get("2GIS URL"),
                "name": name,
                "business_type": item.get("Рубрики") or args.query,
                "description": item.get("Описание"),
                "country": None,
                "city": item.get("Город") or args.city,
                "address": address,
                "latitude": item.get("Широта"),
                "longitude": item.get("Долгота"),
                "phone": phone,
                "email": email,
                "website": website,
                "social_links": [],
                "rating": item.get("Рейтинг"),
                "review_count": item.get("Количество отзывов"),
                "opening_hours": item.get("Время работы"),
                "seller_type": "Business Listing",
                "listing_type": "2GIS Headless Item",
                "discovered_at": now,
                "last_seen_at": now,
                "verification_status": "verified",
                "field_provenance": prov,
            })
        print(json.dumps(leads, ensure_ascii=False))
        return 0


if __name__ == "__main__":
    sys.exit(main())
