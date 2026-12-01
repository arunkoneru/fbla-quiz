# Boardroom Quest

Business event prep for FBLA students: a fun, modern multiple-choice quiz app for middle school and high school students.

> Boardroom Quest is an independent study tool. It is not affiliated with, endorsed by or sponsored by Future Business Leaders of America, Inc. "FBLA" is used only to describe who the app is for. Don't use FBLA's name, logo, emblem or colors as part of the app's own branding.

- **333 questions** across Easy, Medium and Hard, covering FBLA history and traditions, organization and officers, conferences and competitive events, parliamentary procedure, accounting, personal finance, economics, marketing, management, entrepreneurship, business law and ethics, careers and technology.
- Students pick a **level** (or Mixed), the **number of questions** (5 to 50) and an optional **topic**.
- Every option has its own **explanation**, shown right after the student answers.
- **Questions rotate**: each quiz favors questions the student hasn't seen yet, and answer order is shuffled every time.
- **Student dashboard**: their own attempts, scores, progress chart and a full review of each quiz.
- **Admin dashboard**: every student's attempts and scores, filters, and password resets.
- Username and password sign-in, with one admin account set by environment variables.
- **Privacy by design**: students sign up with a username only (no real names or emails), must accept the [Terms of Use](app/terms.html) and [Privacy Policy](app/privacy.html), and can delete their own account and history from **My scores**.

## Student data we store

| Table | What's in it |
| --- | --- |
| `QuizUsers` | username, salted password hash, created date, which policy version was accepted and when |
| `QuizAttempts` | username, level, topic, question ids and answer order, answers chosen, score, start and finish times |

Nothing else. Accounts created before the username-only rule had a free-text "Your name" field; that value is erased the next time the student signs in. If you change what is collected, update `app/privacy.html` and bump `POLICY_VERSION` in `api/src/lib/handlers.js`.

## How it's built

| Part | Tech |
| --- | --- |
| Front end (`app/`) | Plain HTML, CSS and JavaScript, no build step |
| API (`api/`) | Azure Functions (Node 20, v4 programming model) |
| Data | Azure Table Storage (tables `QuizUsers` and `QuizAttempts`, created automatically) |
| Hosting | Azure Static Web Apps (Free plan) |

Answers are checked on the server, so the correct answer is never sent to the browser before the student picks one.

## Run it locally

```bash
cd api && npm install && cd ..
ADMIN_PASSWORD=choose-a-password node scripts/dev-server.js
# open http://localhost:4280  (admin username: admin)
```

Locally, data is kept in `.dev-data.json` instead of Azure Storage.

## Settings

| Name | What it is |
| --- | --- |
| `STORAGE_CONNECTION_STRING` | Connection string of your Azure Storage account |
| `AUTH_SECRET` | A long random string used to sign sign-in tokens |
| `ADMIN_USERNAME` | The admin's username (default `admin`) |
| `ADMIN_PASSWORD` | The admin's password |

## Adding or editing questions

Questions live in `api/data/questions.json`. Each one looks like this:

```json
{
  "id": "e101",
  "level": "easy",
  "topic": "Marketing",
  "q": "What is a slogan?",
  "options": ["...", "...", "...", "..."],
  "answer": 2,
  "why": ["why option A is wrong", "why B is wrong", "Correct! why C is right", "why D is wrong"]
}
```

`answer` is the index (0 to 3) of the correct option, and `why` has one explanation per option in the same order. A new topic name automatically shows up in the topic picker. Give every question a unique `id`.

**Live site:** https://green-sand-0a0483b0f.8.azurestaticapps.net

Every push to `main` deploys automatically (see `.github/workflows/deploy.yml`). [DEPLOY.md](DEPLOY.md) explains the manual portal setup, if you ever need to rebuild it by hand.
