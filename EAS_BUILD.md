# APK build

GitHub Actions provides a Gradle debug APK build. The workflow in
`.github/workflows/android-apk.yml` runs `npx expo prebuild --platform android`
and then builds `assembleDebug`.

The generated artifact is uploaded by GitHub Actions and can be downloaded
from the workflow run.
