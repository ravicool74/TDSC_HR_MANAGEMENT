# TDSC Punch-in app

Staff tabhi punch kar sakte hain jab woh office ke daayre (shuru mein 50 meter) ke andar hon aur chehra kam se kam 80% mile. Har punch ke saath office ka naam, pata, latitude, longitude, doori aur face match save hota hai.

## Chalana

Node.js 22.13 ya naya chahiye.

```sh
cd punch-app
npm ci
ADMIN_MOBILE=<10 ank> ADMIN_PIN=<6 ank> npm start
```

App `http://localhost:8080` par khulega. Phone par camera aur GPS sirf HTTPS address par chalte hain.

| Setting | Kaam |
| --- | --- |
| `ADMIN_MOBILE`, `ADMIN_PIN` | Admin ka login. Inhe badalkar restart karne se admin ka login badal jata hai. |
| `DATA_DIR` | Database ka folder. Default `punch-app/data`. |
| `PORT` | Default 8080. |
| `GEOCODER_URL` | Office ka pata dhoondhne wali service. Default OpenStreetMap Nominatim, jiski [usage policy](https://operations.osmfoundation.org/policies/nominatim/) lagu hoti hai. Sirf office ki location bheji jaati hai, staff ki nahi. |

## Render par

Repository ka `render.yaml` free plan par test ke liye hai. Free plan ka disk har restart ya 15 minute ki neend ke baad khaali ho jata hai. Asli staff ke liye paid plan lein, persistent disk jodein, aur `DATA_DIR` ko us disk ke path par set karein. App ko ek hi instance par chalayein.

## Pehli baar

1. Admin login karein, **Office** mein office jodein. Office mein khade hokar "yahi location lein" dabayein.
2. **Staff** mein naam, mobile aur 6 ank ka PIN bharein.
3. Employee ki sahmati lekar uska chehra register karein.

## 80% ka matlab

Face library do chehron ke beech doori batati hai. 80% ko 0.5 ki doori par rakha gaya hai. Lagbhag 60 photo ke ek chhote public set par is line par ek hi insaan ke 37 mein se 36 jode mile, aur alag logon ke 239 jodon mein se koi nahi mila. Asli staff aur phone par natija alag ho sakta hai.

## Seemayein

- Sir ghumane ki jaanch chhapi hui photo ko rokti hai, lekin chalta hua video ya nakli camera pakadna pakka nahi hai.
- Nakli GPS app browser se pakadna mumkin nahi hai.
- Building ke andar GPS 50 meter se zyada galat ho sakta hai.
- Photo save nahi hoti. Chehre ke number database mein bina encryption ke rehte hain, isliye `DATA_DIR` aur uske backup ko surakshit rakhein.
- Login mobile aur PIN se hai. SMS OTP abhi nahi hai.

## Test

```sh
npm test
```
