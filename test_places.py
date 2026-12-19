"""Check local place matches and the generated diary data."""

import csv
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from build_demo import demo_locations
from photos_heatmap import Location, match_places, render_html, write_outputs
from places import PlaceIndex


class DemoTests(unittest.TestCase):
    def test_demo_contains_only_fictional_items(self):
        html = render_html(demo_locations(), demo=True)
        self.assertIn('data-demo="true"', html)
        rows = json.loads(html.split('id="photo-data">')[1].split("</script>")[0])
        self.assertEqual(len(rows), 399)
        self.assertEqual(len({row[9] for row in rows}), 14)
        self.assertEqual(len({row[11] for row in rows}), 39)
        for index, row in enumerate(rows, 1):
            self.assertEqual(row[0], f"fictional-{index}")
            self.assertTrue(row[5].startswith("DEMO_"))
            self.assertEqual(row[8], "")


class CountryGapTests(unittest.TestCase):
    def matches(self, captures):
        photos = [
            Location(str(i), taken, 0, 0, None, "", code, False, "")
            for i, (taken, code) in enumerate(captures)
        ]
        places = Mock()
        places.lookup.side_effect = lambda lat, lon, code: (code, "Town", 42) if code else ("", "", None)
        result = match_places(photos, places)
        return [result[photo.key] for photo in photos]

    def test_unmatched_photos_between_captures_in_one_country(self):
        matches = self.matches([
            ("2000-01-01T13:00:00Z", "NZ"),
            ("2000-01-01T12:00:00Z", ""),
            ("2000-01-01T11:00:00Z", ""),
            ("2000-01-01T10:00:00Z", "NZ"),
        ])
        self.assertEqual(matches[1:3], [("NZ", "", None)] * 2)
        self.assertEqual(matches[0], ("NZ", "Town", 42))

    def test_leave_ambiguous_gaps_unmatched(self):
        matches = self.matches([
            ("2000-02-01", ""),
            ("2000-02-02", "GB"),
            ("2000-02-03", ""),
            ("2000-02-04", "NZ"),
            ("2000-02-08", ""),
            ("2000-02-12", "NZ"),
            ("2000-02-13", ""),
            ("", ""),
        ])
        self.assertEqual([row[0] for row in matches], ["", "GB", "", "NZ", "", "NZ", "", ""])


class PlaceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.places = PlaceIndex()

    def test_same_pin_uses_explicit_city_and_country_for_landmark(self):
        landmark, city, _ = self.border_photos()
        for photos in ([landmark, city], [city, landmark]):
            matches = match_places(photos, self.border_index())
            self.assertEqual(matches["landmark"], matches["city"])
            self.assertEqual(matches["landmark"][:2], ("AA", "North"))

    def test_conflicting_explicit_countries_do_not_override_landmark(self):
        photos = self.border_photos()
        places = self.border_index()
        matches = match_places(photos, places)
        for photo in photos:
            self.assertEqual(matches[photo.key], places.lookup(photo.latitude, photo.longitude, photo.place))

    @staticmethod
    def border_photos():
        return [
            Location(key, "", 1.0, 2.0, None, "", name, False, "")
            for key, name in [("landmark", "Museum"), ("city", "North, Alpha"), ("other", "South, Beta")]
        ]

    @staticmethod
    def border_index():
        places = Mock()
        places.countries = {"alpha": "AA", "beta": "BB"}
        places.lookup.side_effect = lambda lat, lon, name: (
            ("AA", "North", 1) if name == "North, Alpha" else ("BB", "South", 2)
        )
        return places

    def test_city_matches(self):
        cases = [
            (51.5074, -0.1278, "Museum", "GB", "London"),
            (-33.8688, 151.2093, "", "AU", "Sydney"),
            (48.8583, 2.2945, "Eiffel Tower", "FR", "Paris"),
            (33.749, -84.388, "Atlanta, Georgia", "US", "Atlanta"),
            (43.7384, 7.4246, "Monaco", "MC", "Monaco"),
        ]
        for lat, lon, label, country, city in cases:
            with self.subTest(city=city):
                self.assertEqual(self.places.lookup(lat, lon, label)[:2], (country, city))

    def test_remote_points_do_not_collect_a_city(self):
        self.assertEqual(self.places.lookup(0, 0, ""), ("", "", None))
        self.assertEqual(self.places.lookup(-25, 135, ""), ("AU", "", None))

    def test_same_name_in_different_countries(self):
        uk = self.places.lookup(51.50853, -0.12574, "London")
        canada = self.places.lookup(42.98339, -81.23304, "London")
        self.assertEqual((uk[0], canada[0]), ("GB", "CA"))
        self.assertNotEqual(uk[2], canada[2])

    def test_output_keeps_csv_columns_and_escapes_metadata(self):
        photo = Location("key", "", 48.8583, 2.2945, None, "</script>", "Paris, France", False, "")
        with tempfile.TemporaryDirectory() as directory, patch("photos_heatmap.PlaceIndex", return_value=self.places):
            output = Path(directory)
            write_outputs(output, [photo])
            html = (output / "heatmap.html").read_text(encoding="utf-8")
            payload = html.split('id="photo-data">')[1].split("</script>")[0]
            row, = json.loads(payload)
            self.assertEqual(row[5], photo.filename)
            self.assertEqual(row[9:11], ["FR", "Paris"])
            self.assertIn("function initDiary()", html)
            self.assertIn('data-demo="false"', html)
            with (output / "locations.csv").open(encoding="utf-8", newline="") as source:
                _, result = csv.reader(source)
                self.assertEqual(result, list(map(str, photo.csv_row())))


if __name__ == "__main__":
    unittest.main()
