"""Pack the GeoNames country and city downloads for local lookup."""

import gzip
import json
import sys
from pathlib import Path
from zipfile import ZipFile


def pack(source):
    codes = {}
    names = {}
    for line in (source / "countryInfo.txt").read_text(encoding="utf-8").splitlines():
        if line.startswith("#") or not line:
            continue
        row = line.split("\t")
        if row[0] not in {"AN", "CS"}:  # Historical codes
            codes[row[16]] = row[0]
            names[row[4]] = row[0]

    with ZipFile(source / "shapes_simplified_low.json.zip") as archive:
        features = json.loads(archive.read("shapes_simplified_low.json"))["features"]
    boundaries = {}
    for feature in features:
        code = codes[feature["properties"]["geoNameId"]]
        geometry = feature["geometry"]
        polygons = geometry["coordinates"]
        if geometry["type"] == "Polygon":
            polygons = [polygons]
        boundaries[code] = [ring for polygon in polygons for ring in polygon]

    cities = []
    with ZipFile(source / "cities5000.zip") as archive, archive.open("cities5000.txt") as lines:
        for line in lines:
            row = line.decode("utf-8").split("\t")
            # Skip districts, historical places and abandoned settlements.
            if row[7] in {"PPL", "PPLC", "PPLG"} or row[7].startswith("PPLA"):
                cities.append([int(row[0]), row[1], row[8], float(row[4]), float(row[5]), int(row[14])])

    with gzip.open(Path(__file__).with_name("places.json.gz"), "wt", encoding="utf-8") as output:
        json.dump([names, boundaries, cities], output, ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    pack(Path(sys.argv[1]))
