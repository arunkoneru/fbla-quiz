# Deploying Boardroom Quest to Azure

This takes about 15 minutes in the Azure portal. Everything fits in free or near-free tiers: Static Web Apps Free plan, plus a Storage account that costs pennies a month at school scale.

## 1. Create a Storage account (holds students and scores)

1. In the [Azure portal](https://portal.azure.com), search **Storage accounts** → **Create**.
2. Pick your subscription, and create a resource group such as `fbla-quest-rg`.
3. Storage account name: something unique like `fblaquest<yourinitials>` (lowercase letters and numbers only).
4. Region: the one closest to you. Performance: **Standard**. Redundancy: **LRS**.
5. Click **Review + create** → **Create**.
6. When it's ready, open it → **Security + networking** → **Access keys** → **Show** next to key1's **Connection string** → copy it. You'll paste it in step 3.

## 2. Create the Static Web App (hosts the site and API)

1. Search **Static Web Apps** → **Create**.
2. Resource group: `fbla-quest-rg`. Name: `fbla-quest`. Plan type: **Free**.
3. Deployment source: **GitHub** → sign in → Organization: your account, Repository: `fbla-quiz`, Branch: `main`.
4. Build details → Build presets: **Custom**, then enter exactly:
   - App location: `app`
   - Api location: `api`
   - Output location: *(leave empty)*
5. **Review + create** → **Create**. Azure adds a GitHub Actions workflow to the repo and deploys automatically.

## 3. Add the app settings

1. Open the Static Web App → **Settings** → **Environment variables** (Production).
2. Add these four, then **Apply**:

| Name | Value |
| --- | --- |
| `STORAGE_CONNECTION_STRING` | the connection string from step 1 |
| `AUTH_SECRET` | a long random string (40+ characters, mash the keyboard) |
| `ADMIN_USERNAME` | the admin username you want, e.g. `admin` |
| `ADMIN_PASSWORD` | a strong admin password |

## 4. Open it

On the Static Web App's **Overview** page, click the **URL** (it looks like `https://something.azurestaticapps.net`). Share it with students: they click **Create account** to sign up. Sign in with the admin username and password to see everyone's scores.

Every push to `main` redeploys the app automatically.

**Optional:** add your own domain under **Settings** → **Custom domains**.
