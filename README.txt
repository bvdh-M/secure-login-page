SECURE LOGIN SYSTEM
===================

A secure authentication system built with Node.js, Express, PostgreSQL, and EJS.


OVERVIEW
========

This project implements a secure registration and login workflow with:

- strong password validation
- bcrypt password hashing
- Google reCAPTCHA on registration and login
- email verification with expiring JWT links
- forgot-password and password-reset flow
- password history to block recent password reuse
- account lockout after repeated failed logins
- session-based authentication


MAIN FEATURES
=============

- User registration with email and password
- Password rules enforced on both client and server
- zxcvbn password strength checking
- Google reCAPTCHA v2 verification
- Email verification before login is allowed
- Resend verification email flow
- Forgot-password flow with expiring reset token
- Password history check for last 5 passwords
- password_changed_at tracking
- Account lockout after 5 failed attempts for 15 minutes
- Protected dashboard after successful login


SECURITY DESIGN
===============

Password Hashing
----------------
Passwords are hashed with bcrypt using 12 salt rounds. Plain-text passwords are never stored in the database.

Password Strength
-----------------
Passwords must:

- be at least 8 characters long
- include uppercase and lowercase letters
- include at least one number
- include at least one special character
- achieve a strong zxcvbn score

Validation is enforced in the browser and again on the server.

CAPTCHA
-------
Google reCAPTCHA v2 is used on registration and login. Tokens are verified server-side.

Email Verification
------------------
New accounts are created with email_verified = false. Users must verify their email before logging in. Verification uses a JWT link with a 2-minute expiry, and unverified users can request a resend.

Password Reset
--------------
Password reset uses an expiring JWT link. When a password is reset:

- the new password is validated again
- the last 5 stored password hashes are checked to block reuse
- password_changed_at is updated

Brute-Force Protection
----------------------
Every login attempt is recorded. After 5 failed attempts within 15 minutes, the account is locked for 15 minutes.

Session Security
----------------
The app uses express-session with:

- httpOnly cookies
- sameSite: strict
- secure: true in production

The server refuses to start if required secrets are missing from .env.

SQL Injection Protection
------------------------
All database access uses parameterized queries through pg.

UUID-Based Identifiers
----------------------
The database uses UUID values as primary keys instead of predictable sequential numeric IDs. This reduces easy record enumeration and supports a more security-conscious identifier design.


PROJECT STRUCTURE
=================

secure-login copy/
|- app.js
|- package.json
|- package-lock.json
|- README.md
|- README.txt
|- Secure_login_register.sql
|- views/
   |- dashboard.ejs
   |- forgot-password.ejs
   |- login.ejs
   |- register.ejs
   |- reset-password.ejs
   |- reset-success.ejs
   |- verify-failed.ejs
   |- verify-pending.ejs
   |- verify-success.ejs


REQUIREMENTS
============

- Node.js 18 or later
- PostgreSQL
- Google reCAPTCHA v2 keys
- Gmail account credentials for email delivery


INSTALLATION
============

1. Install dependencies

   npm install

2. Create the PostgreSQL database

   Example:

   psql -U postgres
   CREATE DATABASE secure_login;
   \q

3. Run the schema

   Use the final schema file:

   psql -U postgres -d secure_login -c "CREATE EXTENSION IF NOT EXISTS pgcrypto;"
   psql -U postgres -d secure_login -f Secure_login_register.sql


ENVIRONMENT VARIABLES
=====================

Create a .env file in the project root by copying .env.example, then provide your own values for:

DB_HOST=localhost
DB_PORT=5432
DB_NAME=secure_login
DB_USER=your_postgres_user
DB_PASSWORD=your_postgres_password

SESSION_SECRET=your_long_random_session_secret
JWT_SECRET=your_long_random_jwt_secret

EMAIL_USER=your_gmail_address
EMAIL_PASS=your_gmail_app_password(Write password without space)

RECAPTCHA_SITE_KEY=your_google_recaptcha_site_key
RECAPTCHA_SECRET_KEY=your_google_recaptcha_secret_key

APP_URL=http://localhost:3000
PORT=3000


RUNNING THE APP
===============

Start normally:

   npm start

Start in watch mode:

   npm run dev

Open:

   http://localhost:3000


ROUTES
======

- / -> redirects to login if logged out, dashboard if logged in
- /register -> registration page
- /login -> login page
- /dashboard -> protected dashboard
- /forgot-password -> request reset email
- /reset-password/:token -> reset password page
- /verify/:token -> email verification route
- /logout -> end session


NOTES FOR MARKER
================

- Use Secure_login_register.sql as the schema file for setup.
- Run CREATE EXTENSION IF NOT EXISTS pgcrypto; before applying the schema so UUID defaults work correctly.
- The project expects a working PostgreSQL server.
- Email verification and password reset require valid Gmail credentials and reCAPTCHA keys in .env.
- This project uses the email address as the account username for registration and login.
- The dashboard is protected and only accessible after successful login.


KNOWN LIMITATIONS
=================

- Sessions are stored in memory, which is acceptable for coursework/demo use but not ideal for production.
- Email delivery depends on external credentials and network access.
- Google reCAPTCHA also depends on external network availability and valid API keys.
- The current dashboard is designed for demonstrating authentication and security features rather than full application functionality.
