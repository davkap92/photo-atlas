"""Look up approximate countries and nearby cities without sending coordinates online."""

import gzip
import json
import math
import unicodedata
from collections import defaultdict
from pathlib import Path


def normalized(name):
    return "".join(c for c in unicodedata.normalize("NFD", name.casefold().strip())
                   if not unicodedata.combining(c))


class PlaceIndex:
    def __init__(self):
        with gzip.open(Path(__file__).with_name("data") / "places.json.gz", "rt", encoding="utf-8") as data:
            names, boundaries, cities = json.load(data)
        self.countries = {normalized(name): code for name, code in names.items()}
        self.countries.update({
            "uk": "GB", "usa": "US", "united states of america": "US", "turkiye": "TR", "palestine": "PS",
            "czech republic": "CZ", "espana": "ES", "italie": "IT", "bosnia & herzegovina": "BA",
        })
        # Only edges in the same latitude band can cross a ray from the photo.
        self.edges = defaultdict(list)
        for code, rings in boundaries.items():
            for ring in rings:
                for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
                    if y1 == y2:
                        continue
                    if y1 > y2:
                        x1, y1, x2, y2 = x2, y2, x1, y1
                    edge = (y1, y2, x1, (x2 - x1) / (y2 - y1), code)
                    for band in range(math.floor(y1 * 10), math.floor(y2 * 10) + 1):
                        self.edges[band].append(edge)

        self.cities = defaultdict(list)
        for city_id, name, code, lat, lon, population in cities:
            # Prefer a large city over a small neighbouring town at similar distances.
            radius = min(18, 3 + math.sqrt(population) / 140)
            self.cities[math.floor(lat), math.floor(lon)].append(
                (lat, lon, code, normalized(name), radius, city_id, name)
            )

    def country_at(self, lat, lon):
        inside = set()
        for south, north, x, slope, code in self.edges.get(math.floor(lat * 10), ()):
            if south <= lat < north and lon < x + (lat - south) * slope:
                inside.symmetric_difference_update((code,))
        return min(inside, default="")

    def lookup(self, lat, lon, place):
        parts = place.split(",")
        label = normalized(parts[0])
        named_country = self.countries.get(normalized(parts[-1]), "")
        country = self.country_at(lat, lon) or named_country
        # Search nearby grid cells, including those across the date line.
        scale = max(0.001, math.cos(math.radians(lat)))
        width = min(180, math.ceil(0.32 / scale))
        best = None
        result = (country, "", None)
        for y in range(math.floor(lat - 0.32), math.floor(lat + 0.32) + 1):
            for x in range(math.floor(lon) - width, math.floor(lon) + width + 1):
                for cy, cx, code, key, radius, city_id, name in self.cities.get((y, (x + 180) % 360 - 180), ()):
                    if country and code not in (country, named_country):
                        continue
                    dx = ((cx - lon + 180) % 360 - 180) * scale
                    km = 111 * math.hypot(cy - lat, dx)
                    # Allow a greater distance for a matching city name. Limit guesses offshore.
                    exact = key == label
                    if km > (35 if exact else radius) or (not country and not exact and km > 5):
                        continue
                    # A nearby city can confirm a country label at a simplified border.
                    score = (code != named_country, not exact, km if exact else (km + 3) / radius)
                    if best is None or score < best:
                        best = score
                        result = (code, name, city_id)
        return result
