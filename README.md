# Co-Atrium

> Casting a new light on communication within the built environment.

Construction coordination software for Singapore SMEs. One project, one view — no more juggling seven tools to coordinate one site.

---

##  Live demo

**[https://yeelaiii.github.io/Co-Atrium/](https://yeelaiii.github.io/Co-Atrium/)**

- Landing page explains the product
- Click **Try Demo** → opens the interactive prototype
- **Story mode** (`app.html?story`, or "Play the story" in the demo guide): a 15-step before vs after of one site instruction. First in a group chat (lost, disputed, unclaimable), then in Co-Atrium. Use ← → to step. Built for presentations and demo day.
- Desktop: phone frame plus a demo guide to switch roles and jump between flows. Phones: runs full-screen.
- No signup, no install. All data is hardcoded for now. Add `?role=qs`, `?role=client` or `?role=new` to the URL to start as another role.

---

##  What's built (prototype phase)

An interactive prototype of the screens in the Co-Atrium Figma file, built in the site theme.

### Project manager
- **Home** — incoming projects and drafts
- **Project threads** — "Needs you" / "All threads" grid with urgency badges (days left), search and filters (status, urgency, VO/RFA/RFI, sender, location)
- **Card triage** — swipe through requests, then open a thread
- **Thread** — site photos, voice note with playback and transcription, history
- **Actions** — reply (type or record), forward, approve, export as email (pick content → To/Cc → editable email), generate document
- **Capture** — camera → mark up the photo (cloud, rectangle, squiggle, zigzag, arrow, text) → location, drawing, classification, voice note → preview with rough cost estimate → send
- **VO status** — client approval window, reminders and escalation
- **Project overview** — description, timeline, documents (contracts, reports, VO/RFI/RFA register), team
- **All projects** — ongoing and completed (archived) projects, project settings, drawings by discipline
- **New project setup** — details, upload documents, invite members, roles

### Quantity surveyor
- Requests to cost, request details, build a quotation from library suggestions, quantities and rates (live totals), quotation summary, submit to PM, quotation library with search

### Client (opens from a link, no install)
- Register (phone verification, email, privacy policy, client agreement, notifications), instructions, decision to approve, details with cost breakdown, approve or reply

### New user
- Sign in / register, language, phone verification, privacy policy, company, role, email, notifications, account created, accept a project invite

### Design language
- Neutral and minimal for now, matching the Figma wireframes: white base, light grey bars (`#ececec`), dark grey ink (`#2b2b2b`) and buttons (`#5e5e5e`)
- Red / amber / green only for urgency
- IBM Plex Sans throughout
- No brand colour yet. In `app.html` the accent lives in one CSS variable (`--teal`, currently grey), so it's a one-line change once the team picks one

### Landing page
`index.html` follows the T7 interim presentation: problem, why it matters (validation insights), the three functions (Capture, Draft email, Flag deadline), one instruction end to end, design principles, the messy-middle customer, competitors, roadmap and team. Screens shown on it are real screenshots of the prototype (`assets/site/`).

---

##  Repo structure

```
Co-Atrium/
├── index.html              # Marketing landing page
├── app.html                # Interactive prototype (single file, no build step)
├── assets/demo/            # Site photos used by the prototype
├── README.md
├── .gitignore
├── docs/
│   └── data-model.md       # Data model spec for the future backend build
├── apps/
│   ├── web/                #  React web app (to be built)
│   ├── mobile/             #  React Native mobile app
│   └── api/                #  Node.js backend API
├── packages/
│   ├── ui/                 #  Shared design system
│   ├── types/              #  Shared TypeScript types
│   └── utils/              #  Shared utility functions
└── .github/workflows/      #  CI/CD
```

`index.html` and `app.html` are the **current deliverables**. The `apps/`, `packages/`, and workflow folders are scaffolded for the next phase of work — building the real product from the prototype.

---

## 📋 Roadmap

- [x] Hi-fi mobile prototype (5 screens + overlays)
- [x] Responsive desktop layout
- [x] Marketing landing page
- [x] Data model spec
- [x] Monorepo scaffold
- [ ] User testing with 2–3 real PMs
- [ ] More/Settings screen build-out
- [ ] New Task / Raise Issue / Upload Drawing forms
- [ ] Build out `apps/web` from the prototype
- [ ] Build out `apps/api` from the data model
- [ ] Build out `apps/mobile`

---

##  How to view locally

Either file works standalone — just open in a browser.

```bash
# Clone the repo
git clone https://github.com/yeelaiii/Co-Atrium.git
cd Co-Atrium

# Open the landing page
open index.html        # macOS
xdg-open index.html    # Linux
start index.html       # Windows

# Or open the prototype directly
open app.html
```

No build step, no dependencies, no server needed. The prototype bundles React, fonts, and all assets inline.

---

