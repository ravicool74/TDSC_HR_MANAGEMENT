# TDSC HR app

Staff, attendance, leave, shifts, salary, payslips, payments aur reports ek hi app mein. Staff phone se punch karte hain, aur punch tabhi hota hai jab woh office ke daayre (shuru mein 50 meter) mein hon aur chehra kam se kam 80% mile. Har punch seedha attendance register mein jata hai, jisse salary banti hai.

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
| `MONGODB_URI` | MongoDB ka connection link. Ho toh saara data wahin rehta hai. |
| `MONGODB_PASSWORD` | Database user ka password, agar `MONGODB_URI` mein sirf user ka naam ho (`mongodb+srv://naam@...`). |
| `DATA_DIR` | `MONGODB_URI` na ho toh database ka folder. Default `punch-app/data`. |
| `PORT` | Default 8080. |
| `GEOCODER_URL` | Office ka pata dhoondhne wali service. Default OpenStreetMap Nominatim, jiski [usage policy](https://operations.osmfoundation.org/policies/nominatim/) lagu hoti hai. Sirf office ki location bheji jaati hai, staff ki nahi. |

## Data kahan rehta hai

**MongoDB (`MONGODB_URI`)**: saara data MongoDB ke `TDSC_HR` database mein rehta hai. App chalu hote waqt use padhkar kaam ki ek copy banata hai, aur har badlav pehle MongoDB mein save hota hai, tabhi screen par "saved" aata hai. MongoDB na mile toh app "save nahi hua" kehta hai. Data kabhi chupchap kachche disk par nahi jata. MongoDB replica set hona chahiye (Atlas ka free cluster hota hai).

**Apna disk (`DATA_DIR`)**: `MONGODB_URI` na ho toh data usi folder ki SQLite file mein rehta hai.

## Render par

1. MongoDB Atlas mein is app ke liye alag database user banayein, jise sirf `TDSC_HR` database par `readWrite` mile.
2. Atlas ke **Network Access** mein Render ke IP ranges jodein. Yeh Render mein service kholkar **Connect** ke **Outbound** tab mein milte hain.
3. Atlas se **Connect**, phir **Drivers** ka connection link lein, aur use Render ke **Environment** mein `MONGODB_URI` naam se daalein. Password ko link se nikaal kar `MONGODB_PASSWORD` mein alag bhi rakh sakte hain. Password wala link code ya chat mein kabhi na daalein.

Render par `MONGODB_URI` ya `DATA_DIR` ke bina app chalu nahi hota, kyunki uska apna disk har deploy, restart ya 15 minute ki neend ke baad khaali ho jata hai. App ko ek hi instance par chalayein, aur live app ka `MONGODB_URI` kisi doosri jagah istemal na karein.

Atlas ke free cluster mein 0.5 GB jagah hai, apna backup nahi milta, aur 30 din tak koi na jude toh woh ruk jata hai. Isliye Settings mein **Download backup** kabhi kabhi lete rahein.

## Pehli baar

1. Admin login karein. **Settings** mein branch jodein (zaroorat ho toh), phir **Punch-in location** mein office mein khade hokar location save karein.
2. **Staff** mein naam, mobile, 6 ank ka PIN aur salary bharein.
3. Employee ki sahmati lekar **Register face** se chehra register karein, ya **Send face link** se unhe link bhejein. Link ek hi baar chalta hai aur 24 ghante mein band ho jata hai. Admin ke alawa yeh kaam Attendance and leave manager, Branch manager aur Assistant manager bhi kar sakte hain.
4. **Send login** se link aur PIN bhejein.

## Download ke link

- Dono phone ke liye ek page: `/download.html`
- Android: `/TDSC_HRMS_APP.apk` (file seedhe download hoti hai; code `../android-app` mein hai)
- iPhone: `/?install=iphone` (Home Screen par lagane ke steps khulte hain, kyunki iPhone par App Store ke bina file se install nahi hota)

## Android par install

App ka link Chrome mein kholein aur **Install app** dabayein. Button na dikhe toh Chrome ke menu mein **Add to Home screen** chunein.

## iPhone par install

App ka link **Safari** mein kholein aur **Install app** dabayein. Wahan likhe steps se app Home Screen par aa jati hai. Phir app ko Home Screen se kholkar ek baar login karein. **Let staff punch from one phone only** wali jaanch chalu ho toh login Home Screen wali app se hi karein, kyunki iPhone usse Safari se alag phone jaisa ginta hai. Payslip aur report **Save or share** se Files, WhatsApp ya Print mein jati hain.

## Employee ka data aur documents

1. Admin **Permissions** mein **Allow everyone** dabata hai, ya kisi ek ke saamne **May fill in own data** par tick karta hai.
2. Employee apni details aur documents bhar kar **Send for checking** dabata hai. Bhejne ke baad woh kuch nahi badal sakta.
3. Usi branch ka Branch manager **Employee data** mein **Verify** karta hai, ya wajah likh kar **Send back**. Branch manager na ho, ya form usi ka ho, toh admin verify karta hai.
4. Admin **Approve and lock** karta hai. Tabhi details staff record mein aati hain, aur phir sirf admin badal sakta hai. **Open for changes** se admin form dobara khol sakta hai.

Naam, mobile, salary, Staff ID aur joining date employee nahi badal sakta. Aadhaar ke sirf aakhri 4 ank likhe jate hain.

## Office ki location Google Map se

**Settings** ke **Punch-in location** mein **Open Google Map** dabayein, office par right-click karke dono number copy karein (phone par office ko daba kar rakhein) aur **Google Map link or location** mein paste karein. Address apne hisab se likhein, phir **Save location** dabayein.

## Staff delete karna

**Staff** mein naam ke saamne **Delete** dabayein (sirf admin). Login, PIN aur chehra turant hat jate hain aur mobile number khaali ho jata hai. Purani attendance, salary, payment aur report wahi rehti hain. **Show deleted** se hataye gaye log dikhte hain, aur **Restore** se wapas aate hain. Unki baaki salary banani ho toh **Salary** mein **Include inactive** chunein. **Settings** ka **Delete all staff** hamesha ke liye hatata hai.

## Salary sheet

**Salary** tab office ki Excel salary sheet ke column aur formule par chalta hai. **Upload salary sheet** se bhari hui sheet (.xlsx) se staff, din aur rakam ek saath aa jate hain, aur **Download salary sheet** usi format mein formule ke saath file deta hai. Naam se staff milaya jata hai. **Staff** tab ka **Download Excel template** (`public/tdsc-staff-template.xlsx`) staff ki poori jaankari, bank, salary breakup, advance, recovery aur arrear ke saath bhara jata hai, aur **Upload staff Excel** se sab ek saath save hota hai. Sirf admin upload kar sakta hai. DA, HRA, EPF, ESIC aur EDLI ke pratishat **Settings** mein hain, aur mahine ke working days Salary tab ke upar. Asli salary ki file repository mein kabhi na daalein.

## Kaun kya dekh sakta hai

Yeh niyam server par lagu hote hain (`lib/policy.js`), sirf screen par nahi.

| Access | Kya dikhta hai |
| --- | --- |
| Employee | Sirf apna record, attendance, leave, expense, client visit aur final payslip. |
| Attendance manager | Sabki attendance lagana. Leave manzoori aur salary nahi. |
| Attendance and leave manager | Har branch ki attendance, leave aur documents. Salary nahi. |
| Branch manager | Upar wala kaam, sirf apni branch ke liye. |
| Assistant manager | Apni branch ki attendance lagana aur chehra register karna. Leave manzoori aur salary nahi. |
| Chartered accountant | Salary, payments, expenses aur reports dekhna. Kuch badal nahi sakta. |
| Admin | Sab kuch. |

## Staff ki details aur niyam

Kisi staff ko kholkar **Details** mein photo, personal, bank, week off, attendance ka tarika, jurmana, overtime aur fixed allowance alag-alag set hote hain. Khaali khaana **Settings** ka niyam leta hai. Fixed allowance, jurmana aur overtime salary sheet wale staff par nahi lagte, kyunki unki salary Excel ke formule se banti hai.

- **Attendance ka tarika:** chehra, location, office ka QR code, ya kahin se bhi (location save hoti hai). QR poster **Settings** ke **Punch-in location** se download hota hai.
- **Ek hi phone:** Settings mein chalu karne par naye phone se punch admin ki manzoori ke baad hi hota hai.
- **Invite link:** link se aayi request Home par dikhti hai. Admin ke jodne tak koi staff nahi banta.
- **Reports:** PF aur ESI ke ank challan bharne ke liye hain. Yeh EPFO ya ESIC ki upload file nahi hai.

## 80% ka matlab

Face library do chehron ke beech doori batati hai. 80% ko 0.5 ki doori par rakha gaya hai. Lagbhag 60 photo ke ek chhote public set par is line par ek hi insaan ke 37 mein se 36 jode mile, aur alag logon ke 239 jodon mein se koi nahi mila. Asli staff aur phone par natija alag ho sakta hai.

Agar do alag log app ko ek jaise lagein, toh register karte waqt app naam aur percent batata hai. Pehle dekhein ki us naam par galat insaan ka chehra toh save nahi hai. Sach mein do alag log hon toh admin **They are two different people, save** dabaye. Kisi ka bhi punch tabhi lagta hai jab chehra kisi aur ke record se zyada apne record ke kareeb ho. **Settings** ka **Check all faces** sabke chehre aapas mein milakar dikhata hai.

## Seemayein

- Sir ghumane ki jaanch chhapi hui photo ko rokti hai, lekin chalta hua video ya nakli camera pakadna pakka nahi hai.
- Nakli GPS app browser se pakadna mumkin nahi hai.
- Building ke andar GPS 50 meter se zyada galat ho sakta hai.
- Registered chehre ki aur har safal punch ki ek chhoti photo save hoti hai (lagbhag 10 KB). Attendance mein naam ke saamne dikhti hai, aur sirf woh employee aur uski attendance dekhne wala office staff dekh sakta hai. Punch ki photo apne aap delete nahi hoti aur backup file mein nahi jaati. Chehre ke number database mein bina encryption ke rehte hain, isliye MongoDB ka link, `DATA_DIR` aur backup ko surakshit rakhein.
- Location sirf punch, meeting aur trip ke waqt save hoti hai. App lagatar kisi ka peecha nahi karta.
- Aadhaar, PAN aur bank ki online jaanch nahi hoti. Admin khud dekhkar tick karta hai. Aadhaar ke sirf aakhri 4 ank rakhe jaate hain.
- Announcement app kholne par dikhta hai, phone par notification nahi aata.
- Login mobile aur PIN se hai. SMS OTP abhi nahi hai.
- Backup file mein salary aur chehre ka data hota hai. Use kisi ko na bhejein.

## Code

- `server.js`, `lib/`: server, permissions, face match, punch ke niyam.
- `lib/mongo.js`: MongoDB se padhna aur har request ke badlav wahan save karna. `lib/db.js` ki nayi table apne aap shamil ho jati hai.
- `public/hr-*.js`, `hr.css`: HR screens. `lib/attendance.js` mein shift aur late ke niyam `hr-extras.js` ke barabar rakhein.
- `public/hr-paysheet.js`: salary sheet ke formule, Excel layout aur upload ki file padhna.
- `public/hr-more.js`: staff ki details, permissions, announcements, expenses, client visits, reports ki list, invite link.
- `public/punch.js`, `device.js`: camera, GPS, punch log, location settings.
- `public/vendor/`: qrcode-generator, jsQR, SheetJS, jsPDF, jsPDF-AutoTable aur Schibsted Grotesk font, unke apne license ke saath.

## Test

```sh
npm test
```

MongoDB wale test tabhi chalte hain jab `MONGODB_TEST_URI` mein ek khaali test replica set ka link ho.
