"""Build a public Photo Atlas demo from fictional trips and GeoNames city centres."""

import gzip
import json
import random
from datetime import datetime, timedelta
from pathlib import Path

from photos_heatmap import Location, render_html


# Each stop specifies a city and the number of fictional captures.
TRIPS = [
    ("2016-04-05", "BE", "Brussels:6 Antwerp:2"),
    ("2017-08-12", "FR", "Paris:37 Lyon:8 Nice:4"),
    ("2018-05-19", "DE", "Hamburg:3 Berlin:19 Dresden:2 Munich:9"),
    ("2018-10-11", "CZ", "Prague:13"),
    ("2019-06-04", "IE", "Dublin:14 Galway:4 Cork:2"),
    ("2019-07-06", "GB", "London:32 Oxford:3 York:4 Edinburgh:9"),
    ("2020-02-01", "HU", "Budapest:8"),
    ("2021-07-10", "NL", "Rotterdam:2 Amsterdam:14"),
    ("2022-05-01", "CH", "Geneva:4 Bern:2"),
    ("2022-08-22", "AT", "Salzburg:4 Vienna:12"),
    ("2023-03-14", "ES", "Madrid:31 Granada:3 Málaga:6 Valencia:4 Barcelona:18"),
    ("2023-09-15", "DK", "Copenhagen:15"),
    ("2024-04-03", "FR", "Bordeaux:5 Paris:11 Marseille:7"),
    ("2025-09-05", "IT", "Venice:7 Florence:12 Rome:28 Naples:4"),
    ("2026-05-17", "PT", "Lisbon:23 Coimbra:3 Porto:5"),
]


def demo_locations():
    with gzip.open(Path(__file__).parent / "data" / "places.json.gz", "rt", encoding="utf-8") as source:
        names, _, cities = json.load(source)
    countries = {code: name for name, code in names.items()}
    # Use the most populous city when more than one has the same name.
    centres = {(code, city): (lat, lon) for _, city, code, lat, lon, _ in sorted(cities, key=lambda row: row[-1])}
    rng = random.Random(891)
    locations = []
    for start, code, stops in TRIPS:
        day = datetime.fromisoformat(start)
        for stop in stops.split():
            city, count = stop.split(":")
            lat, lon = centres[code, city]
            for index in range(int(count)):
                number = len(locations) + 1
                taken = day + timedelta(days=index // 8, hours=8 + (index % 8) * 1.5, minutes=rng.randrange(59))
                video = number % 9 == 0
                locations.append(Location(
                    key=f"fictional-{number}", taken_at=taken.isoformat() + "Z",
                    latitude=round(lat + rng.uniform(-0.005, 0.005), 6),
                    longitude=round(lon + rng.uniform(-0.005, 0.005), 6),
                    timezone_offset=0, filename=f"DEMO_{number:04d}." + ("mp4" if video else "jpg"),
                    place=f"{city}, {countries[code]}", is_video=video, thumbnail_url="",
                ))
            day += timedelta(days=(int(count) + 7) // 8)
    return locations


if __name__ == "__main__":
    output = Path("_site")
    output.mkdir(exist_ok=True)
    page = render_html(demo_locations(), demo=True)
    (output / "index.html").write_text(page, encoding="utf-8")
    print("Wrote _site/index.html")
