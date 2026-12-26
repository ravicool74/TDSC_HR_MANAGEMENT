# TDSC HR Android app

Yeh chhota Android app hosted TDSC HR site ko poori screen par kholta hai. Isme camera, location, file upload aur Downloads mein save karna kaam karta hai. Android 7 ya usse naya chahiye.

**Download link (hamesha yahi rahega):**
https://github.com/ravicool74/tdsc_hr_management/raw/TDSC_HR_BRANCH/download/TDSC-HR.apk

Web page ke liye:

```html
<a href="https://github.com/ravicool74/tdsc_hr_management/raw/TDSC_HR_BRANCH/download/TDSC-HR.apk">Download TDSC HR app</a>
```

## Kab naya APK banana hai

App live site kholta hai, isliye site ke badlav apne aap dikhte hain. Naya APK sirf tab chahiye jab site ka address, app ka naam, icon ya is folder ka code badle. Address `MainActivity.java` ke `HOME` mein hai.

## Naya APK banana

```bash
sudo apt install aapt apksigner zipalign
KEYSTORE=/path/tdsc-hr.jks KEYSTORE_PASS='...' VERSION=2 ./build.sh
```

`VERSION` har baar pichhle se bada rakhein. Phir `build/TDSC-HR.apk` ko `../download/TDSC-HR.apk` par copy karke `TDSC_HR_BRANCH` mein daalein. Link wahi rehta hai.

## Signing key

Update ke liye wahi signing key chahiye jisse pehla APK bana tha. Key kho gayi toh staff ko purana app hata kar naya install karna padega. Yeh repository public hai, isliye key ya password yahan kabhi na daalein.
