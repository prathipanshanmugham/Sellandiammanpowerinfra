// The lessons. One lesson is one job, in a few steps, in English and in everyday Tamil.
//   to:  the screen of the step. "/erp/e/projects/:first?status=in_progress" is the newest project in progress, "/erp/area/:mine"
//        the person's own first area, and "pr_id=:purchase_requests~status=approved" fills a form in from the newest such record.
//        Nothing can be saved while a lesson is on, so a form filled in from real records is safe to play with.
//   at:  what the step is about: a data-tour name on that screen, or a list of names (the first one in sight counts, so a step
//        can point at the side menu on a computer and at the bottom bar on a phone).
// Button names stay as they are on the screen, in both languages. After changing a step, take the pictures and the voice again:
// scripts/learn/README.md.
const w = (k) => (meta) => (meta?.entities?.[k]?.perm || "").includes("w");
const r = (k) => (meta) => !!meta?.entities?.[k] && meta.entities[k].perm.includes("r");
const both = (...f) => (meta, user) => f.every((x) => x(meta, user));
const may = (mod, letter) => (_, user) => (user?.permissions?.[mod] || "").includes(letter);

export const LESSONS = [
  {
    id: "start", area: "start", icon: "house", on: ["/erp"], kw: "begin first new start help how home menu",
    en: { title: "How the app works", sub: "Home, the menu, New, Find and Help" },
    ta: { title: "ஆப் எப்படி வேலை செய்யுது", sub: "Home, மெனு, New, Find, Help" },
    steps: [
      { to: "/erp", at: "todo", en: "This is Home. “To do now” is what waits for you, the most urgent first. Press a line and it opens.", ta: "இதுதான் Home. “To do now”-ல நீங்க இப்போ செய்ய வேண்டியது இருக்கும், அவசரமானது முதல்ல. ஒரு வரியைத் தொட்டா அது திறக்கும்." },
      { to: "/erp", at: ["menu", "bar-menu"], en: "The menu has a few areas, named after the work, like Sales, Projects, Materials and Money. On a phone, press Menu to see them.", ta: "மெனுல Sales, Projects, Materials, Money மாதிரி சில பகுதிதான் இருக்கு. போன்ல Menu-வைத் தொட்டா எல்லாம் வரும்." },
      { to: "/erp/area/:mine", at: "area-rows", en: "An area opens like this. The big rows are for every day, with a number for what is open. The + beside a row adds a new one.", ta: "ஒரு பகுதியைத் திறந்தா இப்படி இருக்கும். தினமும் வேண்டியது பெரிய வரியில இருக்கும், எத்தனை பாக்கின்னு நம்பரும் இருக்கும். பக்கத்துல இருக்கிற + அழுத்தினா புதுசா ஒண்ணு சேர்க்கலாம்." },
      { to: "/erp", at: "new", en: "New adds anything, from any screen: a lead, a daily report, a bill. On a phone it is the yellow + at the bottom.", ta: "எந்த பக்கத்துல இருந்தாலும் புதுசா சேர்க்க New அழுத்துங்க: லீடு, தினசரி ரிப்போர்ட், பில், எதுவா இருந்தாலும். போன்ல அது கீழ இருக்கிற மஞ்சள் +." },
      { to: "/erp", at: "find", en: "Looking for a client, a phone number or a bill? Type it in Find. It finds screens and lessons too.", ta: "ஒரு கிளையன்ட், போன் நம்பர், பில் வேணுமா? Find-ல டைப் பண்ணுங்க. பக்கங்களும் பாடங்களும் கூட அதுல கிடைக்கும்." },
      { to: "/erp", at: "help", en: "If you get stuck, press Help. It explains the screen you are on and shows the lesson for it.", ta: "எங்கயாவது புரியலைன்னா Help அழுத்துங்க. அந்த பக்கம் எதுக்குன்னு சொல்லும், அதுக்கான பாடத்தையும் காட்டும்." },
    ],
  },
  {
    id: "attendance", area: "start", icon: "user-check", on: ["/erp/me", "attendance", "leaves"], kw: "check in out attendance leave payslip salary slip",
    en: { title: "Attendance, leave and payslip", sub: "Check in, ask for leave, see your pay" },
    ta: { title: "வருகை, லீவு, சம்பள சீட்டு", sub: "வருகை போடுறது, லீவு கேட்கிறது, சம்பளம் பார்க்கிறது" },
    steps: [
      { to: "/erp", at: "checkin", en: "When you reach work, press Check in on Home and allow location. In the evening press Check out in the same place.", ta: "வேலைக்கு வந்ததும் Home-ல Check in அழுத்துங்க, லொகேஷனுக்கு Allow கொடுங்க. சாயந்திரம் அதே இடத்துல Check out அழுத்துங்க." },
      { to: "/erp/me", at: "ask-leave", en: "For leave, open your profile and press Ask for leave. Choose the dates and send. You get a notification when it is decided.", ta: "லீவு வேணும்னா உங்க profile-ஐத் திறந்து Ask for leave அழுத்துங்க. தேதியைப் போட்டு அனுப்புங்க. முடிவு ஆனதும் உங்களுக்கு நோட்டிஃபிகேஷன் வரும்." },
      { to: "/erp/me?tab=pay", at: "tabs", en: "Your payslips are under Payslips. Press one to read it or save it.", ta: "உங்க சம்பள சீட்டு Payslips-ல இருக்கும். தொட்டா படிக்கலாம், சேவ் பண்ணிக்கலாம்." },
    ],
  },
  {
    id: "approve", area: "start", icon: "stamp", on: ["/erp/approvals"], kw: "approve reject sanction pending yes no", need: may("approvals", "a"),
    en: { title: "Say yes or no to a request", sub: "Purchases, payments, leave, expenses" },
    ta: { title: "அனுமதி கொடுக்கிறது", sub: "வாங்குறது, பேமெண்ட், லீவு, செலவு" },
    steps: [
      { to: "/erp", at: "todo", en: "Requests that wait for you show on Home as Approve.", ta: "உங்க அனுமதிக்காக காத்திருக்கிறது Home-ல Approve-ன்னு வரும்." },
      { to: "/erp/approvals", at: "approval-row", en: "Each line says what it is for and how much. Press the name to see everything about it.", ta: "எதுக்கு, எவ்வளவுன்னு ஒவ்வொரு வரியிலயும் இருக்கும். முழுசா பார்க்கணும்னா பேரைத் தொடுங்க." },
      { to: "/erp/approvals", at: "approval-buttons", en: "Press Approve, or press Reject and say why. The person who asked is told at once.", ta: "சரின்னா Approve, வேண்டாம்னா Reject அழுத்தி காரணம் சொல்லுங்க. கேட்டவங்களுக்கு உடனே தெரிஞ்சிடும்." },
    ],
  },

  // ---------------------------------------------------------------- sales
  {
    id: "lead", area: "sales", icon: "route", on: ["/erp/crm", "leads", "activities"], kw: "enquiry lead new customer call follow up", need: w("leads"),
    en: { title: "Enter a new enquiry", sub: "From the phone call to the next step" },
    ta: { title: "புது என்குயரி சேர்க்கிறது", sub: "போன் கால்ல இருந்து அடுத்த வேலை வரைக்கும்" },
    steps: [
      { to: "/erp/crm", at: "list-new", en: "Every enquiry is a lead. Press New lead.", ta: "ஒவ்வொரு என்குயரியும் ஒரு லீடு. New lead அழுத்துங்க." },
      { to: "/erp/e/leads?new=1", at: "field-name", en: "Type the name and the phone number. That is enough to start.", ta: "பேரும் போன் நம்பரும் போடுங்க. ஆரம்பிக்க அது போதும்." },
      { to: "/erp/e/leads?new=1", at: "field-service", en: "If you know what they need and which town, choose it. Everything else can wait.", ta: "அவங்களுக்கு என்ன வேணும், எந்த ஊர்ன்னு தெரிஞ்சா போடுங்க. மத்ததெல்லாம் அப்புறம் பார்த்துக்கலாம்." },
      { to: "/erp/e/leads?new=1", at: "save", en: "Press Save. The app gives the lead to a salesperson and says by when to call.", ta: "Save அழுத்துங்க. ஆப் அதை ஒரு சேல்ஸ் ஆளுக்கு கொடுத்து, எப்போக்குள்ள கால் பண்ணணும்னு சொல்லும்." },
      { to: "/erp/e/leads/:first?stage=new", at: "next-step", en: "The yellow button is always the next step. For a new lead it is Log the first call.", ta: "மஞ்சள் பட்டன் எப்பவும் அடுத்து செய்ய வேண்டியதைக் காட்டும். புது லீடுன்னா Log the first call." },
      { to: "/erp/e/leads/:first?stage=new", at: "stage", en: "This line shows how far it has come. Use Move to when a lead jumps ahead, is lost, or has to wait.", ta: "இது எந்த கட்டத்துல இருக்குன்னு இந்த வரி சொல்லும். லீடு முன்னாடி போனாலும், கிடைக்காம போனாலும், காத்திருக்கணும்னாலும் Move to அழுத்துங்க." },
    ],
  },
  {
    id: "quote", area: "sales", icon: "file-signature", on: ["boqs", "proposals", "items"], kw: "estimate quotation proposal boq price offer", need: both(w("boqs"), r("proposals")),
    en: { title: "Make an estimate and a proposal", sub: "Items, prices, approval, sending" },
    ta: { title: "எஸ்டிமேட், கொட்டேஷன் போடுறது", sub: "பொருள், விலை, அனுமதி, அனுப்புறது" },
    steps: [
      { to: "/erp/e/boqs?new=1&lead_id=:leads~stage=survey_done", at: "field-lead_id", en: "Choose the lead, and the title fills itself. For an old client, choose the client and type a title.", ta: "லீடைத் தேர்ந்தெடுத்தா தலைப்பு தானா வரும். பழைய கிளையன்ட்ன்னா, கிளையன்ட்டைத் தேர்ந்தெடுத்து தலைப்பு போடுங்க." },
      { to: "/erp/e/boqs?new=1&lead_id=:leads~stage=survey_done", at: "lines", en: "Add a line for each item. Type a few letters and pick the item: the unit, rate and GST fill themselves. You type only the quantity.", ta: "ஒவ்வொரு பொருளுக்கும் ஒரு வரி சேருங்க. ரெண்டு மூணு எழுத்து டைப் பண்ணி பொருளை எடுத்தா யூனிட், விலை, GST தானா வரும். எவ்வளவுன்னு மட்டும் போடுங்க." },
      { to: "/erp/e/boqs?new=1&lead_id=:leads~stage=survey_done", at: "save", en: "The total is worked out for you. Press Send for approval, or keep it as a draft.", ta: "மொத்தம் தானா கணக்காகும். Send for approval அழுத்துங்க, இல்ல draft-ஆ வெச்சுக்கலாம்." },
      { to: "/erp/e/boqs/:first?status=approved", at: "next-step", en: "Once it is approved, press Make the proposal. That is the quotation the client gets.", ta: "அனுமதி வந்ததும் Make the proposal அழுத்துங்க. கிளையன்ட்டுக்கு போற கொட்டேஷன் அதுதான்." },
      { to: "/erp/e/proposals/:first?status=approved", at: ["next-step", "record-more"], en: "Open it as PDF from More and send it. Then press Mark as sent.", ta: "More-ல Open as PDF அழுத்தி கிளையன்ட்டுக்கு அனுப்புங்க. அப்புறம் Mark as sent அழுத்துங்க." },
      { to: "/erp/e/proposals/:first?status=sent", at: "next-step", en: "When the client says yes, press Client accepted. The next button opens the project.", ta: "கிளையன்ட் சரின்னு சொன்னதும் Client accepted அழுத்துங்க. அடுத்த பட்டன் ப்ராஜெக்ட்டைத் திறக்கும்." },
    ],
  },
  {
    id: "tender", area: "sales", icon: "gavel", on: ["tenders", "bank_guarantees", "prequal_docs"], kw: "tender bid emd bank guarantee government", need: w("tenders"),
    en: { title: "Follow a tender", sub: "Dates, EMD and the result" },
    ta: { title: "டெண்டரைக் கவனிக்கிறது", sub: "தேதி, EMD, ரிசல்ட்" },
    steps: [
      { to: "/erp/e/tenders?new=1", at: "field-title", en: "Type the name of the work and who called the tender.", ta: "வேலையோட பேரும், யார் டெண்டர் விட்டாங்கன்னும் போடுங்க." },
      { to: "/erp/e/tenders?new=1", at: "field-due_on", en: "The last date is the most important box. The tender shows on your Home before it.", ta: "கடைசி தேதிதான் ரொம்ப முக்கியம். அதுக்கு முன்னாடியே அது உங்க Home-ல வந்துடும்." },
      { to: "/erp/e/tenders/:first?status=preparing", at: "stage", en: "As the tender moves, change where it stands here: preparing, submitted, opened, won or lost.", ta: "டெண்டர் நகர நகர இங்க மாத்துங்க: தயாராகுது, போட்டாச்சு, திறந்தாச்சு, கிடைச்சது, கிடைக்கல." },
      { to: "/erp/e/tenders/:first?status=preparing", at: "tabs", en: "Estimates and bank guarantees for this tender stay with it, in these tabs.", ta: "இந்த டெண்டருக்கான எஸ்டிமேட்டும் பேங்க் கேரண்டியும் இந்த டேப்ல இருக்கும்." },
    ],
  },

  // ---------------------------------------------------------------- projects
  {
    id: "project", area: "projects", icon: "hard-hat", on: ["projects", "milestones"], kw: "project job site progress profit schedule", need: r("projects"),
    en: { title: "See how a project is going", sub: "Progress, money and what is stuck" },
    ta: { title: "ப்ராஜெக்ட் எப்படிப் போகுதுன்னு பார்க்கிறது", sub: "வேலை, பணம், எது நின்னு போச்சு" },
    steps: [
      { to: "/erp/e/projects", at: "list-rows", en: "Every job is here. Press one to open it.", ta: "எல்லா வேலையும் இங்க இருக்கும். ஒண்ணைத் தொட்டா திறக்கும்." },
      { to: "/erp/e/projects/:first?status=in_progress", at: "project-numbers", en: "Work done is the bar; the dark mark shows where the plan says it should be today. Beside it are the value and what is billed.", ta: "எவ்வளவு வேலை முடிஞ்சிருக்குன்னு இந்த கோடு காட்டும். இன்னைக்கு எங்க இருந்திருக்கணும்னு கருப்பு குறி காட்டும். பக்கத்துல வேலையோட மதிப்பும் போட்ட பில்லும் இருக்கும்." },
      { to: "/erp/e/projects/:first?status=in_progress", at: "tabs", en: "Everything about this job is here, in parts: Schedule, Site, Materials, Bills, Quality & safety, Papers. On a phone, press here to choose one.", ta: "இந்த வேலையோட எல்லாமே இங்க பகுதி பகுதியா இருக்கு: Schedule, Site, Materials, Bills, Quality & safety, Papers. போன்ல இங்க தொட்டு தேர்ந்தெடுங்க." },
      { to: "/erp/e/projects/:first?status=in_progress&tab=site", at: "tabs", en: "Each part holds a few lists. Pick one, and press New to add to it. The project is filled in already.", ta: "ஒவ்வொரு பகுதியிலயும் சில பட்டியல் இருக்கும். ஒண்ணை எடுத்து New அழுத்துங்க. ப்ராஜெக்ட் பேர் தானா வந்திருக்கும்." },
    ],
  },
  {
    id: "daily-report", area: "projects", icon: "clipboard-list", on: ["dprs", "hindrances", "mb_entries"], kw: "daily report dpr site photo manpower progress", need: w("dprs"),
    en: { title: "Send the daily site report", sub: "Work, people and photos in two minutes" },
    ta: { title: "தினசரி சைட் ரிப்போர்ட் அனுப்புறது", sub: "வேலை, ஆட்கள், போட்டோ, ரெண்டு நிமிஷத்துல" },
    steps: [
      { to: "/erp/e/dprs?new=1&project_id=:projects~status=in_progress", at: "field-project_id", en: "Press New, then Daily report. Choose your project. The date is today.", ta: "New அழுத்தி Daily report எடுங்க. உங்க ப்ராஜெக்ட்டைத் தேர்ந்தெடுங்க. தேதி இன்னைக்குன்னே இருக்கும்." },
      { to: "/erp/e/dprs?new=1&project_id=:projects~status=in_progress", at: "field-work_done", en: "Add a line for each work done today, with how much.", ta: "இன்னைக்கு செஞ்ச ஒவ்வொரு வேலைக்கும் ஒரு வரி, எவ்வளவுன்னு போடுங்க." },
      { to: "/erp/e/dprs?new=1&project_id=:projects~status=in_progress", at: "field-manpower", en: "Enter how many people worked: electricians, helpers, our own and the subcontractor's.", ta: "எத்தனை பேர் வேலை செஞ்சாங்கன்னு போடுங்க: எலக்ட்ரீஷியன், ஹெல்பர், நம்ம ஆட்கள், சப்கான்ட்ராக்டர் ஆட்கள்." },
      { to: "/erp/e/dprs?new=1&project_id=:projects~status=in_progress", at: "field-photos", en: "Add photos with the phone camera.", ta: "போன் கேமராலயே போட்டோ எடுத்து சேருங்க." },
      { to: "/erp/e/dprs?new=1&project_id=:projects~status=in_progress", at: "save", en: "Press Save. The project manager can see it at once.", ta: "Save அழுத்துங்க. ப்ராஜெக்ட் மேனேஜர் உடனே பார்க்கலாம்." },
    ],
  },
  {
    id: "ra-bill", area: "projects", icon: "receipt-indian-rupee", on: ["ra_bills", "variations"], kw: "ra bill running account measurement certified", need: w("ra_bills"),
    en: { title: "Make a running (RA) bill", sub: "From work done to the client's certificate" },
    ta: { title: "ரன்னிங் பில் (RA bill) போடுறது", sub: "செஞ்ச வேலையில இருந்து கிளையன்ட் ஒத்துக்கிற வரைக்கும்" },
    steps: [
      { to: "/erp/e/ra_bills?new=1&project_id=:projects~status=in_progress", at: "field-project_id", en: "Choose the project and the last date of the bill.", ta: "ப்ராஜெக்ட்டையும் பில்லோட கடைசி தேதியையும் போடுங்க." },
      { to: "/erp/e/ra_bills?new=1&project_id=:projects~status=in_progress", at: "lines", en: "The items of the last bill are listed. Enter only the quantity done in this bill. The app remembers what was billed before.", ta: "போன பில்ல இருந்த ஐட்டம் எல்லாம் தானா வரும். இந்த பில்ல செஞ்ச அளவை மட்டும் போடுங்க. முன்னாடி போட்ட பில்லை ஆப் ஞாபகம் வெச்சிருக்கும்." },
      { to: "/erp/e/ra_bills?new=1&project_id=:projects~status=in_progress", at: "save", en: "Send it for approval inside the company first.", ta: "முதல்ல கம்பெனிக்குள்ள அனுமதிக்கு அனுப்புங்க." },
      { to: "/erp/e/ra_bills/:first?status=submitted", at: "next-step", en: "After the client checks it, press Record certification and enter the amount they agreed to.", ta: "கிளையன்ட் பார்த்ததும் Record certification அழுத்தி, அவங்க ஒத்துக்கிட்ட தொகையைப் போடுங்க." },
      { to: "/erp/e/ra_bills/:first?status=certified", at: "next-step", en: "Then press Make the invoice. The tax invoice opens with everything filled in.", ta: "அப்புறம் Make the invoice அழுத்துங்க. எல்லாம் நிரப்பின டேக்ஸ் இன்வாய்ஸ் திறக்கும்." },
    ],
  },
  {
    id: "liaison", area: "projects", icon: "landmark", on: ["liaisons"], kw: "tnpdcl tneb ceig approval service connection energise", need: w("liaisons"),
    en: { title: "TNPDCL and CEIG applications", sub: "Every stage until the supply is on" },
    ta: { title: "TNPDCL, CEIG விண்ணப்பம்", sub: "கரண்ட் வர வரைக்கும் ஒவ்வொரு கட்டமும்" },
    steps: [
      { to: "/erp/e/liaisons?new=1", at: "field-kind", en: "Choose what you are applying for and the project.", ta: "எதுக்கு விண்ணப்பம், எந்த ப்ராஜெக்ட்ன்னு தேர்ந்தெடுங்க." },
      { to: "/erp/e/liaisons?new=1", at: "field-next_follow_up", en: "Always set the next follow-up date. On that day it shows on your Home.", ta: "அடுத்து எப்போ போய்க் கேட்கணும்னு தேதி போடுங்க. அன்னைக்கு அது உங்க Home-ல வரும்." },
      { to: "/erp/e/liaisons/:first", at: "stage", en: "When the office moves it, press Move to. The client sees the stage in their own login.", ta: "ஆபீஸ்ல நகர்ந்ததும் Move to அழுத்துங்க. கிளையன்ட்டும் அவங்க லாகின்ல இதைப் பார்ப்பாங்க." },
    ],
  },
  {
    id: "permit", area: "projects", icon: "shield-check", on: ["permits", "toolbox_talks", "incidents"], kw: "permit to work ptw ht safety loto", need: w("permits"),
    en: { title: "Work permit for HT and risky work", sub: "Ask, get a yes, work, close" },
    ta: { title: "HT வேலைக்கு அனுமதி சீட்டு (permit)", sub: "கேளுங்க, அனுமதி வாங்குங்க, வேலை செய்யுங்க, மூடுங்க" },
    steps: [
      { to: "/erp/e/permits?new=1&project_id=:projects~status=in_progress&ptype=ht_work", at: "field-ptype", en: "Before any HT, height or hot work, press New work permit. Choose the project and the kind of work.", ta: "HT, உயரம், வெல்டிங் வேலைக்கு முன்னாடி New work permit அழுத்துங்க. ப்ராஜெக்ட்டையும் என்ன வேலைன்னும் தேர்ந்தெடுங்க." },
      { to: "/erp/e/permits?new=1&project_id=:projects~status=in_progress&ptype=ht_work", at: "field-precautions", en: "Tick each precaution only after you have done it: switched off, locked, tested, earthed.", ta: "ஒவ்வொரு பாதுகாப்பையும் செஞ்ச பிறகுதான் டிக் பண்ணுங்க: ஆஃப் பண்ணியாச்சு, பூட்டியாச்சு, டெஸ்ட் பண்ணியாச்சு, எர்த் போட்டாச்சு." },
      { to: "/erp/e/permits/:first?status=requested", at: ["next-step", "stage"], en: "Another person has to approve it, because nobody approves their own permit. After the yes, press Start work.", ta: "இன்னொருத்தர்தான் அனுமதி கொடுக்கணும், தன்னோட permit-ஐ தானே அனுமதிக்க முடியாது. அனுமதி வந்ததும் Start work அழுத்துங்க." },
      { to: "/erp/e/permits/:first?status=active", at: "next-step", en: "When the work is over and everybody is clear, close the permit.", ta: "வேலை முடிஞ்சு எல்லாரும் வெளிய வந்ததும் permit-ஐ மூடுங்க." },
    ],
  },
  {
    id: "test-report", area: "projects", icon: "gauge", on: ["test_reports", "instruments", "inspections"], kw: "test certificate megger earth reading", need: w("test_reports"),
    en: { title: "Issue a test certificate", sub: "Readings, result, PDF" },
    ta: { title: "டெஸ்ட் சர்ட்டிஃபிகேட் கொடுக்கிறது", sub: "ரீடிங், ரிசல்ட், PDF" },
    steps: [
      { to: "/erp/e/test_reports?new=1&test_type=ir", at: "field-test_type", en: "Choose the test. The readings to take are listed for you.", ta: "எந்த டெஸ்ட்ன்னு தேர்ந்தெடுங்க. எடுக்க வேண்டிய ரீடிங் எல்லாம் பட்டியலா வரும்." },
      { to: "/erp/e/test_reports?new=1&test_type=ir", at: "field-instrument_id", en: "Choose the instrument. If its calibration is over, the certificate can't be issued.", ta: "எந்த கருவின்னு தேர்ந்தெடுங்க. அதோட கேலிப்ரேஷன் தேதி முடிஞ்சிருந்தா சர்ட்டிஃபிகேட் கொடுக்க முடியாது." },
      { to: "/erp/e/test_reports?new=1&test_type=ir", at: "field-readings", en: "Type each reading, and whether it passed.", ta: "ஒவ்வொரு ரீடிங்கையும் போடுங்க, பாஸா இல்லையான்னும் தேர்ந்தெடுங்க." },
      { to: "/erp/e/test_reports/:first?status=draft", at: "next-step", en: "Press Issue certificate. Then open it as PDF from More.", ta: "Issue certificate அழுத்துங்க. அப்புறம் More-ல PDF-ஆ எடுக்கலாம்." },
    ],
  },

  // ---------------------------------------------------------------- materials
  {
    id: "ask-material", area: "materials", icon: "package-plus", on: ["purchase_requests"], kw: "indent material request requisition need", need: w("purchase_requests"),
    en: { title: "Ask for material", sub: "A request from site to store and purchase" },
    ta: { title: "பொருள் கேட்கிறது", sub: "சைட்ல இருந்து ஸ்டோருக்கும் பர்ச்சேஸுக்கும்" },
    steps: [
      { to: "/erp/e/purchase_requests?new=1&project_id=:projects~status=in_progress", at: "field-project_id", en: "Choose the project, and the date you need the material by.", ta: "எந்த ப்ராஜெக்ட், எந்த தேதிக்குள்ள வேணும்னு போடுங்க." },
      { to: "/erp/e/purchase_requests?new=1&project_id=:projects~status=in_progress", at: "lines", en: "Add each item: type a few letters, pick it, enter the quantity.", ta: "ஒவ்வொரு பொருளையும் சேருங்க: ரெண்டு எழுத்து டைப் பண்ணி எடுங்க, எவ்வளவுன்னு போடுங்க." },
      { to: "/erp/e/purchase_requests?new=1&project_id=:projects~status=in_progress", at: "save", en: "Press Send for approval. Your manager is told at once.", ta: "Send for approval அழுத்துங்க. உங்க மேனேஜருக்கு உடனே தெரிஞ்சிடும்." },
      { to: "/erp/e/purchase_requests/:first", at: "stage", en: "Open your request any time to see where it is: approved, ordered or closed.", ta: "உங்க கோரிக்கை எங்க இருக்குன்னு எப்போ வேணும்னாலும் பார்க்கலாம்: அனுமதி ஆச்சா, ஆர்டர் போட்டாச்சா." },
    ],
  },
  {
    id: "order", area: "materials", icon: "shopping-cart", on: ["purchase_orders", "rfqs", "vendor_quotes", "vendors"], kw: "purchase order po buy vendor rfq quote", need: w("purchase_orders"),
    en: { title: "Order from a vendor", sub: "From an approved request to the order" },
    ta: { title: "வெண்டருக்கு ஆர்டர் போடுறது", sub: "அனுமதி ஆன கோரிக்கையில இருந்து ஆர்டர் வரைக்கும்" },
    steps: [
      { to: "/erp/e/purchase_requests/:first?status=approved", at: "next-step", en: "Open an approved request and press Order this material. To compare prices first, choose Ask vendors for prices under More.", ta: "அனுமதி ஆன கோரிக்கையைத் திறந்து Order this material அழுத்துங்க. முதல்ல விலை ஒப்பிடணும்னா More-ல Ask vendors for prices அழுத்துங்க." },
      { to: "/erp/e/purchase_orders?new=1&pr_id=:purchase_requests~status=approved", at: "field-vendor_id", en: "Choose the vendor. The items and quantities have come from the request.", ta: "வெண்டரைத் தேர்ந்தெடுங்க. பொருளும் அளவும் கோரிக்கையில இருந்து வந்திருக்கும்." },
      { to: "/erp/e/purchase_orders?new=1&pr_id=:purchase_requests~status=approved", at: "lines", en: "Check the rate. The app fills in what you paid last time.", ta: "விலையைப் பாருங்க. போன தடவை கொடுத்த விலையை ஆப் போட்டிருக்கும்." },
      { to: "/erp/e/purchase_orders?new=1&pr_id=:purchase_requests~status=approved", at: "save", en: "Press Send for approval. Bigger orders go to a higher person by themselves.", ta: "Send for approval அழுத்துங்க. பெரிய ஆர்டர்னா மேல இருக்கிறவங்களுக்கு தானா போகும்." },
      { to: "/erp/e/purchase_orders/:first?status=approved", at: "next-step", en: "After approval send the PDF to the vendor, then press Mark sent to vendor.", ta: "அனுமதி வந்ததும் PDF-ஐ வெண்டருக்கு அனுப்பிட்டு Mark sent to vendor அழுத்துங்க." },
    ],
  },
  {
    id: "receive", area: "materials", icon: "package-check", on: ["grns", "/erp/stores", "stores", "cable_drums"], kw: "grn goods receipt inward delivery stock", need: w("grns"),
    en: { title: "Receive goods into the store", sub: "Count, check, add to stock" },
    ta: { title: "வந்த பொருளை ஸ்டோர்ல சேர்க்கிறது", sub: "எண்ணுங்க, பாருங்க, ஸ்டாக்ல சேருங்க" },
    steps: [
      { to: "/erp/stores", at: "receive", en: "When material arrives, open Stock and press Goods received.", ta: "பொருள் வந்ததும் Stock திறந்து Goods received அழுத்துங்க." },
      { to: "/erp/e/grns?new=1&po_id=:purchase_orders~status=sent", at: "field-po_id", en: "Choose the purchase order. Everything still to come is listed for you.", ta: "எந்த ஆர்டர்ன்னு தேர்ந்தெடுங்க. இன்னும் வர வேண்டியது எல்லாம் தானா பட்டியல்ல வரும்." },
      { to: "/erp/e/grns?new=1&po_id=:purchase_orders~status=sent", at: "lines", en: "Count it. If something is missing or broken, change the received or the accepted quantity.", ta: "எண்ணிப் பாருங்க. ஏதாவது குறைஞ்சாலோ உடைஞ்சிருந்தாலோ அளவை மாத்துங்க." },
      { to: "/erp/e/grns?new=1&po_id=:purchase_orders~status=sent", at: "save", en: "Press Save.", ta: "Save அழுத்துங்க." },
      { to: "/erp/e/grns/:first?status=draft", at: "next-step", en: "Then press Put into stock. Only now is it in the store.", ta: "அப்புறம் Put into stock அழுத்துங்க. இதுக்கு அப்புறம்தான் ஸ்டாக்ல சேரும்." },
    ],
  },
  {
    id: "issue", area: "materials", icon: "truck", on: ["material_moves", "tools"], kw: "issue material site return transfer dispatch challan", need: w("material_moves"),
    en: { title: "Send material to a site", sub: "Issue, return and transfer" },
    ta: { title: "சைட்டுக்கு பொருள் அனுப்புறது", sub: "அனுப்புறது, திரும்ப வாங்குறது, ஸ்டோர் மாத்துறது" },
    steps: [
      { to: "/erp/stores", at: "issue", en: "Open Stock and press Send material.", ta: "Stock திறந்து Send material அழுத்துங்க." },
      { to: "/erp/e/material_moves?new=1&mtype=issue", at: "field-mtype", en: "Choose what is happening: to a site, back from a site, or to another store. Then choose the store and the project.", ta: "என்ன நடக்குதுன்னு தேர்ந்தெடுங்க: சைட்டுக்கு போகுதா, சைட்ல இருந்து வருதா, வேற ஸ்டோருக்கா. அப்புறம் ஸ்டோர், ப்ராஜெக்ட் தேர்ந்தெடுங்க." },
      { to: "/erp/e/material_moves?new=1&mtype=issue", at: "lines", en: "Add the items and quantities. You can't send more than the store has.", ta: "பொருளையும் அளவையும் சேருங்க. ஸ்டோர்ல இருக்கிறதை விட அதிகமா அனுப்ப முடியாது." },
      { to: "/erp/e/material_moves?new=1&mtype=issue", at: "save", en: "Press Save, then Confirm on the next page. The stock goes down and the cost goes to the project.", ta: "Save அழுத்தி, அடுத்த பக்கத்துல Confirm அழுத்துங்க. ஸ்டாக் குறையும், செலவு ப்ராஜெக்ட்ல சேரும்." },
    ],
  },

  // ---------------------------------------------------------------- service
  {
    id: "service-call", area: "service", icon: "life-buoy", on: ["/erp/service", "tickets", "installed_assets"], kw: "breakdown complaint service ticket call repair", need: w("tickets"),
    en: { title: "Handle a breakdown call", sub: "From the phone call to the finished repair" },
    ta: { title: "ரிப்பேர் கால் வந்தா என்ன செய்யணும்", sub: "கால் வந்ததுல இருந்து ரிப்பேர் முடியற வரைக்கும்" },
    steps: [
      { to: "/erp/service", at: "new-ticket", en: "When a client calls, press New service request.", ta: "கிளையன்ட் கால் பண்ணதும் New service request அழுத்துங்க." },
      { to: "/erp/e/tickets?new=1", at: "field-title", en: "Type what is wrong, in a few words, and choose the client.", ta: "என்ன பிரச்சனைன்னு சுருக்கமா போட்டு, கிளையன்ட்டைத் தேர்ந்தெடுங்க." },
      { to: "/erp/e/tickets?new=1", at: "field-priority", en: "Choose how urgent it is. The time to fix it is set from this and from their AMC.", ta: "எவ்வளவு அவசரம்னு தேர்ந்தெடுங்க. அதை வெச்சும் அவங்க AMC-ஐ வெச்சும் எப்போக்குள்ள முடிக்கணும்னு ஆப் சொல்லும்." },
      { to: "/erp/e/tickets?new=1", at: "field-assigned_to", en: "Choose the technician. The job shows on his Home at once.", ta: "எந்த டெக்னீஷியன்னு தேர்ந்தெடுங்க. அவங்க Home-ல உடனே வந்துடும்." },
      { to: "/erp/e/tickets/:first?status=assigned", at: "next-step", en: "The technician presses Start work at the site, and Resolve after the repair, with what he did.", ta: "டெக்னீஷியன் சைட்டுக்கு போனதும் Start work, வேலை முடிஞ்சதும் Resolve அழுத்தி என்ன செஞ்சாங்கன்னு எழுதணும்." },
    ],
  },
  {
    id: "amc", area: "service", icon: "calendar-check", on: ["amc_contracts", "pm_jobs"], kw: "amc maintenance contract visit renew", need: w("amc_contracts"),
    en: { title: "AMC contracts and visits", sub: "Visits are made for you" },
    ta: { title: "AMC ஒப்பந்தமும் விசிட்டும்", sub: "விசிட் தேதி தானா வரும்" },
    steps: [
      { to: "/erp/e/amc_contracts?new=1", at: "field-account_id", en: "Choose the client, then the equipment, the price and the dates.", ta: "கிளையன்ட், என்ன மெஷின், விலை, தேதி எல்லாம் போடுங்க." },
      { to: "/erp/e/amc_contracts?new=1", at: "field-visits_per_year", en: "Say how many visits a year.", ta: "வருஷத்துக்கு எத்தனை விசிட்ன்னு போடுங்க." },
      { to: "/erp/e/amc_contracts/:first?status=active", at: "tabs", en: "Save it and press Activate. The app then makes all the visits with their dates. They are under Maintenance visits.", ta: "சேவ் பண்ணிட்டு Activate அழுத்துங்க. எல்லா விசிட்டையும் தேதியோட ஆப்பே போட்டுடும். Maintenance visits-ல பார்க்கலாம்." },
      { to: "/erp/e/pm_jobs/:first?status=scheduled", at: "next-step", en: "At the visit press Start visit, tick the checks, and press Complete visit with the client's name.", ta: "விசிட் போனதும் Start visit அழுத்துங்க, பார்த்ததை டிக் பண்ணுங்க, கிளையன்ட் பேரோட Complete visit அழுத்துங்க." },
    ],
  },

  // ---------------------------------------------------------------- money
  {
    id: "invoice", area: "money", icon: "file-text", on: ["invoices", "credit_notes"], kw: "invoice tax bill gst client", need: w("invoices"),
    en: { title: "Bill a client", sub: "Make, check and issue a tax invoice" },
    ta: { title: "கிளையன்ட்டுக்கு பில் போடுறது", sub: "போடுங்க, பாருங்க, கொடுங்க" },
    steps: [
      { to: "/erp/e/invoices?new=1&itype=ra_bill", at: "field-itype", en: "Choose the type. For a running bill or an AMC, choose which one, and the client and the lines fill themselves.", ta: "முதல்ல Type தேர்ந்தெடுங்க. ரன்னிங் பில், AMC-ன்னா எதுன்னு தேர்ந்தெடுத்ததும் கிளையன்ட்டும் வரிகளும் தானா வரும்." },
      { to: "/erp/e/invoices?new=1&itype=tax_invoice", at: "field-account_id", en: "For other work choose the client yourself and add the lines.", ta: "வேற வேலைன்னா கிளையன்ட்டை நீங்களே தேர்ந்தெடுத்து வரிகளைச் சேருங்க." },
      { to: "/erp/e/invoices?new=1&itype=tax_invoice", at: "save", en: "Press Save. It is only a draft now. You can still change it.", ta: "Save அழுத்துங்க. இப்போ இது draft-தான், இன்னும் மாத்தலாம்." },
      { to: "/erp/e/invoices/:first?status=draft", at: "next-step", en: "Check it once, then press Issue invoice. It gets its number now, and after this nobody can edit it.", ta: "ஒரு தடவை பார்த்துட்டு Issue invoice அழுத்துங்க. இப்போதான் நம்பர் வரும். இதுக்கு அப்புறம் யாரும் மாத்த முடியாது." },
      { to: "/erp/e/invoices/:first?status=issued", at: "record-more", en: "Press More, then Open as PDF, and send it to the client.", ta: "More அழுத்தி Open as PDF எடுத்து கிளையன்ட்டுக்கு அனுப்புங்க." },
    ],
  },
  {
    id: "money-in", area: "money", icon: "indian-rupee", on: ["receipts", "/erp/finance"], kw: "receipt payment received collection outstanding", need: w("receipts"),
    en: { title: "Enter money received", sub: "And see who still owes you" },
    ta: { title: "வந்த பணத்தைப் போடுறது", sub: "இன்னும் யார் தரணும்னும் பார்க்கிறது" },
    steps: [
      { to: "/erp/e/invoices/:first?status=issued", at: "next-step", en: "Open the invoice and press Enter money received. The client and the amount are filled in.", ta: "இன்வாய்ஸைத் திறந்து Enter money received அழுத்துங்க. கிளையன்ட்டும் தொகையும் தானா வரும்." },
      { to: "/erp/e/receipts?new=1&account_id=:invoices.account_id~status=issued&amount=:invoices.balance~status=issued", at: "field-amount", en: "Change the amount if they paid less. If they took off TDS, enter it in its own box.", ta: "குறைவா கொடுத்திருந்தா தொகையை மாத்துங்க. TDS பிடிச்சிருந்தா அதுக்கான பெட்டியில போடுங்க." },
      { to: "/erp/e/receipts?new=1&account_id=:invoices.account_id~status=issued&amount=:invoices.balance~status=issued", at: "field-bank_account_id", en: "Choose the bank account it came to, and save.", ta: "எந்த பேங்க் கணக்குக்கு வந்ததுன்னு தேர்ந்தெடுத்து சேவ் பண்ணுங்க." },
      { to: "/erp/finance?tab=collect", at: "owed", en: "Money overview, To collect, shows who owes you and how late it is. Press a name to see the bills.", ta: "Money overview-ல To collect: யார் எவ்வளவு தரணும், எத்தனை நாள் லேட்டுன்னு காட்டும். பேரைத் தொட்டா பில்கள் வரும்." },
    ],
  },
  {
    id: "vendor-bill", area: "money", icon: "file-input", on: ["vendor_bills", "vendor_payments", "sc_bills", "work_orders"], kw: "vendor bill payment supplier pay tds", need: w("vendor_bills"),
    en: { title: "Vendor bill and payment", sub: "Check the bill, then pay it" },
    ta: { title: "வெண்டர் பில்லும் பணமும்", sub: "பில்லைப் பார்த்து, அப்புறம் பணம்" },
    steps: [
      { to: "/erp/e/vendor_bills?new=1&po_id=:purchase_orders~status=received", at: "field-po_id", en: "Choose the purchase order. What was received and not billed yet comes in by itself.", ta: "எந்த ஆர்டர்ன்னு தேர்ந்தெடுங்க. வந்த பொருள்ல இன்னும் பில் ஆகாதது தானா வரும்." },
      { to: "/erp/e/vendor_bills?new=1&po_id=:purchase_orders~status=received", at: "field-bill_no", en: "Type the vendor's own bill number and date, attach a photo, and save.", ta: "வெண்டர் பில்ல இருக்கிற நம்பரும் தேதியும் போட்டு, போட்டோ சேர்த்து சேவ் பண்ணுங்க." },
      { to: "/erp/e/vendor_bills/:first?status=draft", at: "next-step", en: "The app compares it with the order and the goods. If all is right, press Mark verified.", ta: "ஆர்டரோடயும் வந்த பொருளோடயும் ஆப் ஒப்பிட்டுப் பார்க்கும். எல்லாம் சரின்னா Mark verified அழுத்துங்க." },
      { to: "/erp/e/vendor_bills/:first?status=verified", at: "next-step", en: "Then press Pay this bill. After the approval and the bank transfer, press Mark paid and enter the bank reference.", ta: "அப்புறம் Pay this bill அழுத்துங்க. அனுமதி வந்து பணம் அனுப்பினதும் Mark paid அழுத்தி, பேங்க் ரெஃபரன்ஸ் நம்பரைப் போடுங்க." },
    ],
  },
  {
    id: "expense", area: "money", icon: "wallet", on: ["expenses"], kw: "expense petty cash travel food petrol claim", need: w("expenses"),
    en: { title: "Enter an expense", sub: "Petrol, food, small purchases" },
    ta: { title: "செலவு போடுறது", sub: "பெட்ரோல், சாப்பாடு, சின்ன வாங்கல்" },
    steps: [
      { to: "/erp/e/expenses?new=1", at: "field-category", en: "Press New, then Expense. Choose what it was for and type the amount.", ta: "New அழுத்தி Expense எடுங்க. எதுக்கு செலவுன்னு தேர்ந்தெடுத்து, எவ்வளவுன்னு போடுங்க." },
      { to: "/erp/e/expenses?new=1", at: "field-project_id", en: "If it was for a site, choose the project, so the cost goes there.", ta: "சைட்டுக்காக செலவுன்னா ப்ராஜெக்ட்டைத் தேர்ந்தெடுங்க, செலவு அங்க சேரும்." },
      { to: "/erp/e/expenses?new=1", at: "field-bill", en: "Take a photo of the bill.", ta: "பில்லை ஒரு போட்டோ எடுங்க." },
      { to: "/erp/e/expenses?new=1", at: "save", en: "Press Send for approval. When it is approved, accounts pays you back.", ta: "Send for approval அழுத்துங்க. அனுமதி வந்ததும் அக்கவுண்ட்ஸ்ல இருந்து பணம் வரும்." },
    ],
  },

  // ---------------------------------------------------------------- people
  {
    id: "employee", area: "people", icon: "users-round", on: ["employees", "workers"], kw: "employee staff join add salary", need: w("employees"),
    en: { title: "Add an employee", sub: "Details, salary and login" },
    ta: { title: "புது ஸ்டாஃபைச் சேர்க்கிறது", sub: "விவரம், சம்பளம், லாகின்" },
    steps: [
      { to: "/erp/e/employees?new=1", at: "field-name", en: "Type the name, the job and the phone number.", ta: "பேரு, என்ன வேலை, போன் நம்பர் போடுங்க." },
      { to: "/erp/e/employees?new=1", at: "field-monthly_ctc", en: "Enter the monthly salary. Payroll uses this.", ta: "மாச சம்பளம் போடுங்க. சம்பளக் கணக்கு இதை வெச்சுதான்." },
      { to: "/erp/e/employees?new=1", at: "field-user_id", en: "Choose their login, so they can check in, ask for leave and see payslips.", ta: "அவங்க லாகினைத் தேர்ந்தெடுங்க. அப்போதான் அவங்க வருகை போடலாம், லீவு கேட்கலாம், சம்பள சீட்டு பார்க்கலாம்." },
      { to: "/erp/e/employees?new=1", at: "more-details", en: "PF, ESI, bank account and papers are under More details.", ta: "PF, ESI, பேங்க் கணக்கு, பேப்பர்கள் எல்லாம் More details-ல இருக்கு." },
    ],
  },
  {
    id: "payroll", area: "people", icon: "hand-coins", on: ["payroll_runs", "advances"], kw: "salary payroll wages month pay slip", need: w("payroll_runs"),
    en: { title: "Pay the monthly salaries", sub: "The app works it out, you check it" },
    ta: { title: "மாச சம்பளம் போடுறது", sub: "ஆப் கணக்கு போடும், நீங்க பாருங்க" },
    steps: [
      { to: "/erp/e/payroll_runs?new=1", at: "field-month", en: "Press New payroll, choose the month, and press Work it out.", ta: "New payroll அழுத்தி, மாசத்தைத் தேர்ந்தெடுத்து, Work it out அழுத்துங்க." },
      { to: "/erp/e/payroll_runs/:first?status=draft", at: "payslips", en: "Everybody's days, salary, cuts and final pay are listed. If the days are wrong, press Edit and correct them. The rest is worked out again.", ta: "எல்லாரோட நாள், சம்பளம், பிடித்தம், கையில வர்றது எல்லாம் இருக்கும். நாள் தப்பா இருந்தா Edit அழுத்தி மாத்துங்க, மத்தது தானா கணக்காகும்." },
      { to: "/erp/e/payroll_runs/:first?status=draft", at: "next-step", en: "Send it for approval. After you pay from the bank, press Mark paid. Each person then sees the payslip.", ta: "அனுமதிக்கு அனுப்புங்க. பேங்க்ல இருந்து பணம் போட்டதும் Mark paid அழுத்துங்க. அப்புறம் எல்லாருக்கும் சம்பள சீட்டு தெரியும்." },
    ],
  },

  // ---------------------------------------------------------------- reports and office
  {
    id: "owner", area: "reports", icon: "activity", on: ["/erp/ceo", "/erp/reports", "/erp/calendar"], kw: "ceo owner reports kpi excel overview", need: may("ceo", "r"),
    en: { title: "The owner's five minutes", sub: "CEO view, reports and expiry dates" },
    ta: { title: "முதலாளிக்கு அஞ்சு நிமிஷம்", sub: "CEO view, ரிப்போர்ட், முடியற தேதி" },
    steps: [
      { to: "/erp/ceo", at: "ceo-alerts", en: "Open CEO view each morning. Needs you lists what could cost money or time, with the amount.", ta: "தினமும் காலைல CEO view திறங்க. பணமோ நேரமோ வீணாகக் கூடியது எல்லாம் Needs you-ல தொகையோட இருக்கும்." },
      { to: "/erp/ceo", at: "ceo-numbers", en: "Below are the main numbers, compared with the time before.", ta: "கீழ முக்கியமான கணக்கு, முன்னாடி எப்படி இருந்ததுன்னு ஒப்பிட்டு இருக்கும்." },
      { to: "/erp/reports", at: "report-list", en: "For more, open Reports. Every report can be saved as Excel or PDF.", ta: "இன்னும் விவரம் வேணும்னா Reports திறங்க. எல்லா ரிப்போர்ட்டையும் Excel இல்ல PDF-ஆ எடுக்கலாம்." },
      { to: "/erp/calendar", at: "expiry", en: "The Expiry calendar shows licences, insurance and guarantees that end soon.", ta: "Expiry calendar-ல சீக்கிரம் முடியப் போற லைசென்ஸ், இன்சூரன்ஸ், கேரண்டி எல்லாம் இருக்கும்." },
    ],
  },
  {
    id: "logins", area: "office", icon: "key-round", on: ["/erp/users"], kw: "login user password role access add staff", need: may("users", "w"),
    en: { title: "Give a person a login", sub: "Role, branch and the first password" },
    ta: { title: "ஒருத்தருக்கு லாகின் கொடுக்கிறது", sub: "ரோல், கிளை, முதல் பாஸ்வேர்ட்" },
    steps: [
      { to: "/erp/users", at: "list-new", en: "Open Logins & roles and press New login.", ta: "Logins & roles திறந்து New login அழுத்துங்க." },
      { to: "/erp/users?new=1", at: "login-role", en: "Type the name and email. The role decides which screens the person sees.", ta: "பேரும் இமெயிலும் போடுங்க. எந்த ரோல் கொடுக்கிறீங்களோ, அதுக்கான பக்கங்கள் மட்டும்தான் அவங்களுக்குத் தெரியும்." },
      { to: "/erp/users?new=1", at: "save", en: "Save, then send the link to the person. They choose their own password. The link works for seven days.", ta: "சேவ் பண்ணி, வர்ற லிங்க்கை அவங்களுக்கு அனுப்புங்க. அவங்களே பாஸ்வேர்ட் வெச்சுப்பாங்க. லிங்க் ஏழு நாள் வேலை செய்யும்." },
    ],
  },
  {
    id: "setup", area: "office", icon: "cog", on: ["/erp/settings", "branches", "bank_accounts"], kw: "settings setup company first start approval limit payroll", need: may("settings", "w"),
    en: { title: "Set up the company", sub: "What to do before the team starts" },
    ta: { title: "கம்பெனியை செட் பண்றது", sub: "டீம் ஆரம்பிக்கிறதுக்கு முன்னாடி செய்ய வேண்டியது" },
    steps: [
      { to: "/erp/settings", at: "tabs", en: "Open Company settings. Fill in the invoice number, bank details and work times.", ta: "Company settings திறங்க. பில் நம்பர், பேங்க் விவரம், வேலை நேரம் எல்லாம் போடுங்க." },
      { to: "/erp/settings?tab=approvals", at: "tabs", en: "Under Approvals say who may say yes, and up to what amount.", ta: "Approvals-ல யார் அனுமதி கொடுக்கலாம், எவ்வளவு தொகை வரைக்கும்னு சொல்லுங்க." },
      { to: "/erp/settings?tab=payroll", at: "tabs", en: "Under Payroll switch on PF, ESI, professional tax and TDS if they apply to you.", ta: "Payroll-ல PF, ESI, professional tax, TDS உங்களுக்கு வேணும்னா On பண்ணுங்க." },
      { to: "/erp/e/bank_accounts", at: "list-new", en: "Add your bank and cash accounts with today's balance.", ta: "உங்க பேங்க், கேஷ் கணக்கை இன்னைக்கு இருக்கிற பணத்தோட சேருங்க." },
      { to: "/erp/e/items", at: "list-new", en: "Add the items you buy and sell. Estimates and orders fill themselves from this list.", ta: "நீங்க வாங்குற, விக்கிற பொருளைச் சேருங்க. எஸ்டிமேட்டும் ஆர்டரும் இதுல இருந்துதான் தானா நிரம்பும்." },
      { to: "/erp/users", at: "list-new", en: "Last, give each person a login. Now the team can start.", ta: "கடைசியா ஒவ்வொருத்தருக்கும் லாகின் கொடுங்க. இனி டீம் ஆரம்பிக்கலாம்." },
    ],
  },
  {
    id: "website", area: "office", icon: "newspaper", on: ["/erp/website", "services", "products", "gallery", "testimonials", "insights", "faqs", "jobs"], kw: "website cms text photo publish", need: may("cms", "w"),
    en: { title: "Change the website", sub: "Words, photos and Publish" },
    ta: { title: "வெப்சைட்டை மாத்துறது", sub: "எழுத்து, போட்டோ, Publish" },
    steps: [
      { to: "/erp/website", at: "tabs", en: "Open Website editor. Each tab is one part of the website.", ta: "Website editor திறங்க. ஒவ்வொரு டேப்பும் வெப்சைட்டோட ஒரு பகுதி." },
      { to: "/erp/website", at: "publish", en: "Change the words, look with See it first, then press Publish. Only then do visitors see it.", ta: "எழுத்தை மாத்துங்க, See it first-ல பாருங்க, அப்புறம் Publish அழுத்துங்க. அதுக்கு அப்புறம்தான் எல்லாருக்கும் தெரியும்." },
      { to: "/erp/e/gallery", at: "list-new", en: "Photos, articles and job openings have their own lists. Add one here and switch on Published.", ta: "போட்டோ, கட்டுரை, வேலை வாய்ப்புக்கு தனி பட்டியல் இருக்கு. இங்க சேர்த்து Published on பண்ணுங்க." },
    ],
  },
];
