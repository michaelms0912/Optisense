# Set up accounts

The website works without this. Until it is done, the **Sign in** button stays hidden and everything is saved in the browser.

Accounts use [Firebase](https://firebase.google.com), run by Google. You need your own free project, because it decides who can read your players' data.

## 1. Create the project

1. Open the [Firebase console](https://console.firebase.google.com) and choose **Create a project**. Google Analytics is not needed.
2. Open **Authentication**, choose **Get started**, then **Sign-in method**.
3. Turn on **Email/Password**. Leave the passwordless option off.
4. Turn on **Google** and pick a support email. People see this address when they sign in.
5. Open **Authentication → Settings → Authorized domains** and add `michaelms0912.github.io`.

## 2. Create the database

1. Open **Firestore Database** and choose **Create database**. Pick **production mode** and a location near your players. The location can't be changed later.
2. Open the **Rules** tab, replace everything with the contents of [firestore.rules](../firestore.rules) and choose **Publish**.

Don't skip the rules. They are what stops one player from reading another player's history.

## 3. Connect the website

1. Open **Project settings → General → Your apps** and add a **Web** app. Firebase Hosting is not needed.
2. Copy four values into [firebase.config.json](../firebase.config.json):

```json
{
  "apiKey": "…",
  "authDomain": "your-project.firebaseapp.com",
  "projectId": "your-project",
  "appId": "…"
}
```

3. Commit the file to `main`. The website rebuilds itself and shows **Sign in**.

These four values identify the project and are visible to every visitor of the website, so it is fine to commit them. The rules protect the data. Never commit a service account key or any other private key.

## What is stored online

| Data | Where |
| --- | --- |
| Email address, sign-in method and password hash | Firebase Authentication |
| Session settings, optional context and ratings, file names and fingerprints, compact HUD and outline patterns, detection decisions, flick results, review labels and manual fixes | Firestore, under the player's own ID |
| Default settings and the current guided test | Firestore, under the player's own ID |

Videos are never uploaded. People can delete their account and all of its data from the **Account** window. As the project owner, you can also see this data in the Firebase console, so tell your players that.

The free plan has daily limits on reads, writes and storage. If the site grows, check usage in the console and [Firebase's pricing](https://firebase.google.com/pricing). When a limit is reached, changes stay on the player's device and are sent later.

## Test changes

`npm run test:accounts` runs the website against local stand-ins for Authentication and Firestore. It never touches a real project. It needs the [Firebase CLI](https://firebase.google.com/docs/cli) and Java, and covers sign-up, Google sign-in, password reset, two devices, offline changes, sign-out, account deletion and the database rules. Run `npm run build:test` first.
