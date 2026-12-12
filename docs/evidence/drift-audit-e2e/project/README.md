# Evening dispatch

At pickup the courier scans the manifest to collect each cleared parcel.
A customer can have several parcels on the same run. Each needs its own scan.
Finance clears payment and the warehouse confirms packing. Hold a parcel if
either team has yet to clear it.

Run `node manifest.mjs --check` before pickup. When it passes, use `node manifest.mjs`
to print the JSON sent to the courier. The shift dashboard uses `processed`
for the daily total. The shift lead compares the scan list with the packing
sheet before handing over the parcels.
