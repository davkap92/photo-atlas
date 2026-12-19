# Local place data

The file `places.json.gz` contains a reduced copy of the [GeoNames geographic database](https://www.geonames.org/export/). GeoNames provides the data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The build script keeps country names and codes, simplified boundary rings, and selected cities and towns. It keeps the ID, name, country code, coordinates and population of each place. The output HTML includes only the matches for your photos.

## Update the data

1. Download `countryInfo.txt`, `shapes_simplified_low.json.zip` and `cities5000.zip` from the [GeoNames export directory](https://download.geonames.org/export/dump/). Keep the ZIP files intact.
2. From the project folder, run `python3 data/build.py /path/to/downloads`.
3. Run `python3 -m unittest` to check the data. Build the heatmap again to use the new data.
