#!/usr/bin/env python3
"""
Isolated Avito SDK worker for LeadHunter.
Uses eminsk/avito-sdk (MIT License) with commercial seller filtering (`only_company=True`),
without TLS spoofing, proxy rotation, or anti-bot bypasses.
"""
import argparse
import json
import sys
from datetime import datetime, timezone


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--query", required=True)
    ap.add_argument("--city", default="rossiya")
    ap.add_argument("--limit", type=int, default=20)
    args = ap.parse_args()

    try:
        from avito_sdk import AvitoClient, SearchFilter  # type: ignore
    except ImportError as exc:
        sys.stderr.write(f"avito_sdk not installed: {exc}\n")
        return 2

    client = AvitoClient(timeout=20, max_retries=1, enable_tracking=False)
    flt = SearchFilter(query=args.query, region=args.city, only_company=True)
    now = datetime.now(timezone.utc).isoformat()
    leads = []

    for item in client.search(flt, limit=max(1, args.limit)):
        seller_name = getattr(item, "seller_name", None)
        title = getattr(item, "title", "") or ""
        name = (seller_name or title).strip()
        if not name:
            continue
        url = getattr(item, "url", None)
        phone = getattr(item, "phone", None)
        coords = getattr(item, "coords", None) or {}
        prov = {"name": "avito"}
        if url:
            prov["source_url"] = "avito"
        if phone:
            prov["phone"] = "avito"
        leads.append({
            "source": "avito",
            "source_record_id": str(getattr(item, "id", "")),
            "source_url": url,
            "name": name,
            "business_type": getattr(item, "category_name", None) or args.query,
            "description": getattr(item, "description", None) or title,
            "country": "Russia",
            "city": getattr(item, "location_name", None) or args.city,
            "address": getattr(item, "address", None),
            "latitude": coords.get("lat"),
            "longitude": coords.get("lng"),
            "phone": phone,
            "email": None,
            "website": None,
            "social_links": [url] if url else [],
            "rating": None,
            "review_count": None,
            "opening_hours": None,
            "seller_type": "Business Seller" if seller_name else "Business Listing",
            "listing_type": "Avito Commercial Listing",
            "discovered_at": now,
            "last_seen_at": now,
            "verification_status": "verified" if seller_name else "unverified",
            "field_provenance": prov,
        })

    print(json.dumps(leads, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
