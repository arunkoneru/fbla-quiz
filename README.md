# FBLA Quest

A fun, modern multiple-choice quiz app for FBLA middle school and high school students.

- **612 questions** across Easy, Medium and Hard in two sections:
  - **Introduction to FBLA** (364 questions), grouped into the 11 knowledge areas in FBLA's 2026-27 event guidelines: history, structure, corporate and division bylaws, dress code, programs, publications, pledge/mission/goals/creed, deadlines, high school competitive events, website and communications, and partners.
  - **Business topics** (248 questions): parliamentary procedure, accounting, personal finance, economics, marketing, management, entrepreneurship, business law and ethics, careers and technology.
- Students pick a **section**, a **level** (or Mixed), the **number of questions** (up to 100) and an optional **topic**.
- **Mock test** for Introduction to FBLA: 100 questions in 50 minutes like the real event, spread across all 11 knowledge areas, with no feedback until the end, a question map, flag-for-review, auto-submit when time runs out, and a score breakdown by knowledge area.
- Every option has its own **explanation**, shown right after the student answers.
- **Questions rotate**: each quiz favors questions the student hasn't seen yet, and answer order is shuffled every time.
- **Student dashboard**: their own attempts, scores, progress chart and a full review of each quiz.
- **Admin dashboard**: every student's attempts and scores, filters, and password resets.
- Username and password sign-in, with one admin account set by environment variables.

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

`answer` is the index (0 to 3) of the correct option, and `why` has one explanation per option in the same order. Every question also has a `section` (`intro` or `business`). A new topic name automatically shows up in the topic picker, and Introduction to FBLA mock tests draw from every topic in that section. Give every question a unique `id`.

**Live site:** https://green-sand-0a0483b0f.8.azurestaticapps.net

Every push to `main` deploys automatically (see `.github/workflows/deploy.yml`). [DEPLOY.md](DEPLOY.md) explains the manual portal setup, if you ever need to rebuild it by hand.
