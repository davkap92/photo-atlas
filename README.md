# Google Photos heatmap

Get coordinates from your signed-in Google Photos library. Use Photo Atlas to explore where and when you took photos and videos. You need Python 3.10 or later and a browser.

These examples use fictional data for 399 photos and videos across Europe. The heatmap shows where most photos were taken. The [travel diary](#explore-the-travel-diary) groups them by country and date.

![Photo Atlas heatmap of Europe with location filters and a capture timeline from 2016 to 2026](https://github.com/user-attachments/assets/58a7e9a3-5d0d-43c2-bb57-33089e8f67ff)

## Export location data

1. Follow the [Google Photos Toolkit installation instructions](https://github.com/xob0t/Google-Photos-Toolkit#how-to-install). Use version 3.2.0 or later.
2. Open [Google Photos](https://photos.google.com/) in the browser where you installed the Toolkit. Sign in to your account.
3. Open the Toolkit and choose **Library** as the source. For a quick check, set a date range that includes photos with known locations.
4. Choose **Export Metadata**. Save the `metadata.csv` file. Check the Toolkit log for errors before using the export.

## Make the heatmap

Run this command from the project folder. Change the input path if your download is in a different folder.

```sh
python3 photos_heatmap.py "$HOME/Downloads/metadata.csv" --output output
```

Open `output/heatmap.html` in your browser.

- Search for a place or filename. Filter by capture date, time of day, or media type.
- Choose a year on the timeline or select **Play years** to see how locations change over time.
- Switch between **Heatmap** and **Points**. Click a hotspot or select an item to view its capture time and open it in Google Photos.
- Select **Light mode** in the header to switch the interface and map to a light theme.

The `output/locations.csv` file contains one row for each item with coordinates. Items with the same coordinates increase the heat at that point. The script skips rows marked as unowned and counts repeated media keys once.

The Toolkit can export coordinates as integers scaled by 10 million. The script detects these values and converts them to decimal degrees. Use `--coordinate-format e7` to specify this format explicitly, including for points very close to 0° latitude and 0° longitude.

The Python script runs locally. The browser loads the map libraries and base map tiles online. The HTML file contains your exact coordinates and photo metadata.

The Toolkit uses the Google Photos website. It can export coordinates for photos with estimated locations. The CSV does not label those rows as estimated. To check the source of a location, open the photo's Info panel in Google Photos.

## Explore the travel diary

Select **Travel diary** in the header. The diary starts with all mapped items. Map filters do not limit the diary.

![Example travel diary with 14 flags, 39 cities and towns, and a dated travel log](https://github.com/user-attachments/assets/a66c1ee2-04be-4a69-8c65-6219c03d276f)

- Search for a place or choose a year. The totals show distinct flags, cities and towns, and days with photos or videos.
- Select a flag to see entries for that country or territory. The year on each flag is the first capture year in the results.
- Select **Cities & towns** to sort places by item count. The dates show the first and last captures.
- Select an entry to see its items on the map. **Show on map** opens all items in the current diary selection. Both actions replace the map filters. Select **×** beside the selection to remove it.

The travel log starts a new entry when the country changes or the gap between captures exceeds seven days. Dates use the capture time zone when available. These entries can include time at home and stopovers.

The script uses the coordinates, place labels and local [GeoNames data](data/README.md) to estimate countries and nearby cities. Matches can be inaccurate near borders, coasts and suburbs.

If photos at the same coordinates give different country matches, the script checks their labels. It uses a confirmed city and country for a landmark at that pin if the explicit labels agree. It keeps the original place names in the photo details.

If items have no country match, the script checks the nearest matched captures before and after them. If both captures are in the same country and are at most seven days apart, the script assigns that country to the items. It leaves the city blank. Other unmatched items stay in the log without a flag. The diary works offline.
