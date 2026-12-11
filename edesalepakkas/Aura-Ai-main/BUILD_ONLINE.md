# Build the AURA APK online (GitHub Actions)

1. Push this whole repository to GitHub (keep `.github/workflows/build-apk.yml`).
2. Open the **Actions** tab -> **Build AURA APK** -> **Run workflow** (it also runs on every push to `main`).
3. When the run is green, download the **AURA-debug-APK** artifact, unzip it and install `app-debug.apk` on your phone.

This builds a debug APK (not Play Store signed). If you reinstall over an older build and something looks stale, uninstall AURA first.
