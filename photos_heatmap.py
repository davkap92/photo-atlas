#!/usr/bin/env python3
"""Build a photo density map from a Google Photos Toolkit metadata export."""

import argparse
import csv
import json
import math
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

from places import PlaceIndex, normalized


CSV_FIELDS = ("mediaKey", "takenAt", "latitude", "longitude")
TEMPLATE_PATH = Path(__file__).with_name("heatmap.html")


@dataclass(frozen=True)
class Location:
    key: str
    taken_at: str
    latitude: float
    longitude: float
    timezone_offset: int | None
    filename: str
    place: str
    is_video: bool
    thumbnail_url: str

    def csv_row(self):
        return self.key, self.taken_at, self.latitude, self.longitude

    def map_row(self, match):
        return (
            *self.csv_row(), self.timezone_offset, self.filename, self.place,
            self.is_video, self.thumbnail_url, *match,
        )


def match_places(locations, places):
    """Resolve conflicting labels and country gaps before filtering."""
    matches = {}
    captures = []
    by_point = defaultdict(list)
    for item in locations:
        matches[item.key] = places.lookup(item.latitude, item.longitude, item.place)
        by_point[item.latitude, item.longitude].append(item)
        try:
            taken = datetime.fromisoformat(item.taken_at.replace("Z", "+00:00"))
        except ValueError:
            continue
        if taken.tzinfo is None:
            taken = taken.replace(tzinfo=timezone.utc)
        captures.append((taken, item.key))

    # A landmark name can give a different country from an explicit city at the same pin.
    for items in by_point.values():
        if len(items) < 2 or len({matches[item.key][0] for item in items}) == 1:
            continue
        confirmed = set()
        named_countries = set()
        inferred = []
        for item in items:
            parts = item.place.split(",")
            named = places.countries.get(normalized(parts[-1])) if len(parts) > 1 else None
            code, city, _ = matches[item.key]
            if not named:
                inferred.append(item.key)
                continue
            named_countries.add(named)
            if named == code and city and normalized(parts[0]) == normalized(city):
                confirmed.add(matches[item.key])
        if len(named_countries) == 1 and len(confirmed) == 1:
            match = confirmed.pop()
            for key in inferred:
                matches[key] = match

    # Only use the two original matches around a gap. Never infer a city.
    captures.sort(key=lambda capture: capture[0])
    previous = None
    for index, (taken, key) in enumerate(captures):
        country = matches[key][0]
        if not country:
            continue
        if previous is not None and index > previous + 1:
            start, start_key = captures[previous]
            if matches[start_key][0] == country and taken - start <= timedelta(days=7):
                for _, missing_key in captures[previous + 1:index]:
                    matches[missing_key] = (country, "", None)
        previous = index
    return matches


def coordinates(row, coordinate_format):
    try:
        latitude = float(row["latitude"] or "")
        longitude = float(row["longitude"] or "")
    except ValueError:
        return None
    if not math.isfinite(latitude) or not math.isfinite(longitude):
        return None

    scaled = coordinate_format == "e7" or (
        coordinate_format == "auto" and max(abs(latitude), abs(longitude)) > 360
    )
    if scaled:
        if not latitude.is_integer() or not longitude.is_integer():
            return None
        latitude /= 10_000_000
        longitude /= 10_000_000

    if -90 <= latitude <= 90 and -180 <= longitude <= 180:
        return latitude, longitude
    return None


def read_locations(path, coordinate_format="auto"):
    locations = {}
    counts = Counter()

    with path.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        required = {"mediaKey", "latitude", "longitude"}
        if not required.issubset(reader.fieldnames or []):
            raise ValueError("Expected a Google Photos Toolkit CSV with mediaKey, latitude and longitude columns.")

        for row in reader:
            counts["rows"] += 1
            if (row.get("isOwned") or "").strip().casefold() == "false":
                counts["shared"] += 1
                continue

            point = coordinates(row, coordinate_format)
            if point is None:
                counts["no_coordinates"] += 1
                continue

            media_key = (row["mediaKey"] or "").strip()
            if not media_key:
                counts["no_key"] += 1
                continue
            if media_key in locations:
                counts["duplicates"] += 1
                continue

            offset_text = (row.get("timezoneOffsetMs") or "").strip()
            offset = int(offset_text) if offset_text.lstrip("-").isdigit() else None
            if offset is not None and abs(offset) > 14 * 3_600_000:
                offset = None
            filename = row.get("fileName") or ""
            duration = (row.get("durationMs") or "").strip()
            is_video = duration.isdigit() and int(duration) > 0
            is_video = is_video or Path(filename).suffix.lower() in {".mp4", ".mov", ".mkv", ".avi", ".webm"}
            locations[media_key] = Location(
                media_key, row.get("takenAt") or "", *point, offset, filename,
                row.get("locationName") or "", is_video, row.get("thumbnailUrl") or "",
            )

    return locations.values(), counts


def render_html(locations, *, demo=False):
    template = TEMPLATE_PATH.read_text(encoding="utf-8")
    css = TEMPLATE_PATH.with_suffix(".css").read_text(encoding="utf-8")
    script = TEMPLATE_PATH.with_suffix(".js").read_text(encoding="utf-8")
    diary = TEMPLATE_PATH.with_name("diary.js").read_text(encoding="utf-8")
    matches = match_places(locations, PlaceIndex())
    data = json.dumps([item.map_row(matches[item.key]) for item in locations], separators=(",", ":"), allow_nan=False)
    # A filename or place can contain markup. Keep it inside the JSON data block.
    data = data.replace("<", "\\u003c")
    html = template.replace("__HEATMAP_CSS__", css).replace("__HEATMAP_JS__", script)
    html = html.replace("__DEMO__", "true" if demo else "false")
    return html.replace("__DIARY_JS__", diary).replace("__HEATMAP_DATA__", data)


def write_outputs(directory, locations):
    html = render_html(locations)

    directory.mkdir(parents=True, exist_ok=True)
    with (directory / "locations.csv").open("w", encoding="utf-8", newline="") as output:
        writer = csv.writer(output)
        writer.writerow(CSV_FIELDS)
        writer.writerows(item.csv_row() for item in locations)
    (directory / "heatmap.html").write_text(html, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("metadata", type=Path, help="CSV from the Toolkit Export Metadata action")
    parser.add_argument("--output", type=Path, default=Path("output"), help="Output directory (default: output)")
    parser.add_argument(
        "--coordinate-format", choices=("auto", "degrees", "e7"), default="auto",
        help="Coordinate format. E7 values are degrees multiplied by 10 million (default: auto).",
    )
    args = parser.parse_args()

    try:
        locations, counts = read_locations(args.metadata, args.coordinate_format)
    except (OSError, ValueError, csv.Error) as error:
        parser.exit(1, f"{error}\n")

    print(
        f"Read {counts['rows']:,} rows. Found {len(locations):,} unique items with coordinates. "
        f"Skipped {counts['no_coordinates']:,} without valid coordinates, {counts['shared']:,} marked as unowned, "
        f"{counts['no_key']:,} without a media key and {counts['duplicates']:,} duplicate rows.",
        flush=True,
    )
    if not locations:
        parser.exit(1, "No coordinate data to map. Check that the export includes photos with locations.\n")

    inputs = {args.metadata.resolve(), TEMPLATE_PATH.resolve()}
    if any((args.output / name).resolve() in inputs for name in ("locations.csv", "heatmap.html")):
        parser.error("Choose an output directory that does not overwrite the input CSV or map template.")
    try:
        write_outputs(args.output, locations)
    except OSError as error:
        parser.exit(1, f"{error}\n")
    print(f"Wrote {args.output / 'locations.csv'} and {args.output / 'heatmap.html'}")


if __name__ == "__main__":
    main()
