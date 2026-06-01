require('dotenv').config();

const express = require('express');
const { Pool } = require('pg');
const bcrypt = require('bcrypt');
const session = require('express-session');
const path = require('path');
const zxcvbn = require('zxcvbn');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');

const RECAPTCHA_SECRET = process.env.RECAPTCHA_SECRET_KEY;
const RECAPTCHA_SITE_KEY = process.env.RECAPTCHA_SITE_KEY;
const JWT_SECRET = process.env.JWT_SECRET;
const APP_URL = process.env.APP_URL || 'http://localhost:3000';

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

if (!process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET is not set in .env — server cannot start safely');
}
if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is not set in .env — server cannot start safely');
}
if (!process.env.EMAIL_USER) {
  throw new Error('EMAIL_USER is not set in .env — email features cannot run safely');
}
if (!process.env.EMAIL_PASS) {
  throw new Error('EMAIL_PASS is not set in .env — email features cannot run safely');
}
if (!process.env.RECAPTCHA_SECRET_KEY) {
  throw new Error('RECAPTCHA_SECRET_KEY is not set in .env — server cannot start safely');
}
if (!process.env.RECAPTCHA_SITE_KEY) {
  throw new Error('RECAPTCHA_SITE_KEY is not set in .env — server cannot start safely');
}

const app = express();
const PORT = process.env.PORT || 3000;

const pool = new Pool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

pool.connect((err) => {
  if (err) {
    console.error('Database connection failed:', err.message);
  } else {
    console.log('Connected to PostgreSQL database');
  }
});

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 1000 * 60 * 60 * 24,
  }
}));

async function isAccountLocked(email) {
  const result = await pool.query(
    `SELECT locked_until FROM account_lockouts
     WHERE email = $1 AND locked_until > NOW()
     ORDER BY locked_until DESC LIMIT 1`,
    [email]
  );
  if (result.rows.length > 0) {
    return result.rows[0].locked_until;
  }
  return null;
}

async function countRecentFailedAttempts(email) {
  const result = await pool.query(
    `WITH last_success AS (
       SELECT MAX(attempt_time) AS last_success_time
       FROM login_attempts
       WHERE email = $1 AND success = true
     )
     SELECT COUNT(*) FROM login_attempts
     WHERE email = $1
       AND success = false
       AND attempt_time > GREATEST(
         NOW() - INTERVAL '15 minutes',
         COALESCE((SELECT last_success_time FROM last_success), '-infinity'::timestamptz)
       )`,
    [email]
  );
  return parseInt(result.rows[0].count);
}

async function recordLoginAttempt(email, success, ip) {
  await pool.query(
    `INSERT INTO login_attempts (email, success, ip_address)
     VALUES ($1, $2, $3)`,
    [email, success, ip]
  );
}

async function lockAccount(email) {
  await pool.query(
    `INSERT INTO account_lockouts (email, locked_until)
     VALUES ($1, NOW() + INTERVAL '15 minutes')`,
    [email]
  );
}

async function verifyCaptcha(token) {
  try {
    const response = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams({
        secret: RECAPTCHA_SECRET,
        response: token
      })
    });

    const data = await response.json();
    return { ok: data.success, serviceError: false };
  } catch (err) {
    console.error('CAPTCHA verification service error:', err.message);
    return { ok: false, serviceError: true };
  }
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function generateVerificationToken(email) {
  return jwt.sign(
    { email: normalizeEmail(email), type: 'email-verification' },
    JWT_SECRET,
    { expiresIn: '2m' }
  );
}

function verifyToken(token) {
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded.email;
  } catch (err) {
    return null;
  }
}

async function sendVerificationEmail(email, token) {
  const verificationUrl = `${APP_URL}/verify/${token}`;
  
  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: 'Verify Your Email Address',
    html: `
      <h2>Welcome to Secure Login!</h2>
      <p>Thank you for registering. Please verify your email address by clicking the link below:</p>
      <p><a href="${verificationUrl}" style="background-color: #007bff; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block;">Verify Email</a></p>
      <p>Or paste this link in your browser: ${verificationUrl}</p>
      <p>This link will expire in 2 minutes.</p>
      <p>If you did not create this account, please ignore this email.</p>
    `
  };

  return transporter.sendMail(mailOptions);
}

async function resendVerificationEmail(email) {
  const verificationToken = generateVerificationToken(email);
  return sendVerificationEmail(email, verificationToken);
}

function generatePasswordResetToken(email) {
  return jwt.sign(
    { email: normalizeEmail(email), type: 'password-reset' },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function verifyPasswordResetToken(token) {
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded.type === 'password-reset' ? decoded.email : null;
  } catch {
    return null;
  }
}

async function sendPasswordResetEmail(email, token) {
  const resetUrl = `${APP_URL}/reset-password/${token}`;

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: 'Reset Your Password',
    html: `
      <h2>Password reset request</h2>
      <p>Click the button below to reset your password. This link is valid for 1 hour.</p>
      <p><a href="${resetUrl}" style="background-color: #007bff; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block;">Reset Password</a></p>
      <p>If you did not request a password reset, you can safely ignore this email.</p>
    `
  };

  return transporter.sendMail(mailOptions);
}

function validatePassword(password) {
  if (!password || password.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Z]/.test(password)) return 'Password must include at least one uppercase letter.';
  if (!/[a-z]/.test(password)) return 'Password must include at least one lowercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must include at least one number.';
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password must include at least one special symbol.';
  const strengthResult = zxcvbn(password);
  if (strengthResult.score < 4) return 'Password is too weak. Please choose a stronger password.';
  return null;
}

async function isEmailVerified(email) {
  const result = await pool.query(
    'SELECT email_verified FROM users WHERE email = $1',
    [normalizeEmail(email)]
  );
  if (result.rows.length > 0) {
    return result.rows[0].email_verified;
  }
  return false;
}

async function markEmailAsVerified(email) {
  await pool.query(
    'UPDATE users SET email_verified = true, updated_at = NOW() WHERE email = $1',
    [normalizeEmail(email)]
  );
}

app.get('/', (req, res) => {
  if (req.session.userId) return res.redirect('/dashboard');
  res.redirect('/login');
});

app.get('/register', (req, res) => {
  if (req.session.userId) return res.redirect('/dashboard');

  res.render('register', {
    error: null,
    formData: {},
    recaptchaSiteKey: RECAPTCHA_SITE_KEY
  });
});

app.post('/register', async (req, res) => {
  const { email, password, confirmPassword } = req.body;
  const normalizedEmail = normalizeEmail(email);

  const captchaToken = req.body['g-recaptcha-response'];

  if (!captchaToken) {
    return res.render('register', {
      error: 'Please complete the CAPTCHA.',
      formData: { email: normalizedEmail },
      recaptchaSiteKey: RECAPTCHA_SITE_KEY
    });
  }

  const captchaResult = await verifyCaptcha(captchaToken);

  if (captchaResult.serviceError) {
    return res.render('register', {
      error: 'CAPTCHA service is temporarily unavailable. Please try again.',
      formData: { email: normalizedEmail },
      recaptchaSiteKey: RECAPTCHA_SITE_KEY
    });
  }

  if (!captchaResult.ok) {
    return res.render('register', {
      error: 'CAPTCHA verification failed. Please try again.',
      formData: { email: normalizedEmail },
      recaptchaSiteKey: RECAPTCHA_SITE_KEY
    });
  }

  if (!email || !password || !confirmPassword) {
    return res.render('register', {
      error: 'All fields are required.',
      formData: { email: normalizedEmail },
      recaptchaSiteKey: RECAPTCHA_SITE_KEY
    });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(normalizedEmail)) {
    return res.render('register', {
      error: 'Please enter a valid email address.',
      formData: { email: normalizedEmail },
      recaptchaSiteKey: RECAPTCHA_SITE_KEY
    });
  }

  if (password.length < 8) {
  return res.render('register', {
    error: 'Password must be at least 8 characters.',
    formData: { email: normalizedEmail },
    recaptchaSiteKey: RECAPTCHA_SITE_KEY
  });
}

const hasUpper   = /[A-Z]/.test(password);
const hasLower   = /[a-z]/.test(password);
const hasNumber  = /[0-9]/.test(password);
const hasSpecial = /[^A-Za-z0-9]/.test(password);

if (!hasUpper || !hasLower || !hasNumber || !hasSpecial) {
  return res.render('register', {
    error: 'Password must include uppercase, lowercase, a number and a special symbol.',
    formData: { email: normalizedEmail },
    recaptchaSiteKey: RECAPTCHA_SITE_KEY
  });
}

const strengthResult = zxcvbn(password);
if (strengthResult.score < 4) {
  return res.render('register', {
    error: 'Password is too weak. Please choose a stronger password.',
    formData: { email: normalizedEmail },
    recaptchaSiteKey: RECAPTCHA_SITE_KEY
  });
}

  if (password !== confirmPassword) {
    return res.render('register', {
      error: 'Passwords do not match.',
      formData: { email: normalizedEmail },
      recaptchaSiteKey: RECAPTCHA_SITE_KEY
    });
  }

  try {
    const existing = await pool.query(
      'SELECT id, email_verified FROM users WHERE email = $1',
      [normalizedEmail]
    );

    if (existing.rows.length > 0) {
      const existingUser = existing.rows[0];

      if (existingUser.email_verified) {
        return res.render('register', {
          error: 'An account with this email already exists.',
          formData: { email: normalizedEmail },
          recaptchaSiteKey: RECAPTCHA_SITE_KEY
        });
      }

      try {
        await resendVerificationEmail(normalizedEmail);
        return res.render('verify-pending', {
          email: normalizedEmail,
          message: 'This account already exists but is not verified. We sent you a new verification email.'
        });
      } catch (emailErr) {
        console.error('Resend verification error:', emailErr.message);
        return res.render('verify-pending', {
          email: normalizedEmail,
          message: 'This account already exists but is not verified. We could not resend the verification email right now. Please try again using the button below.'
        });
      }
    }

    const saltRounds = 12;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    const result = await pool.query(
      'INSERT INTO users (email, password_hash, email_verified) VALUES ($1, $2, false) RETURNING id',
      [normalizedEmail, passwordHash]
    );

    const userId = result.rows[0].id;

    await pool.query(
      'INSERT INTO password_history (user_id, hashed_password) VALUES ($1, $2)',
      [userId, passwordHash]
    );

    const verificationToken = generateVerificationToken(normalizedEmail);

    try {
      await sendVerificationEmail(normalizedEmail, verificationToken);
    } catch (emailErr) {
      console.error('Email sending error:', emailErr.message);
      return res.render('verify-pending', {
        email: normalizedEmail,
        message: 'Your account was created, but we could not send the verification email. Please use the resend button below.'
      });
    }

    res.render('verify-pending', { email: normalizedEmail, message: '' });

  } catch (err) {
    console.error('Register error:', err.message);
    res.render('register', {
      error: 'Something went wrong. Please try again.',
      formData: { email: normalizedEmail },
      recaptchaSiteKey: RECAPTCHA_SITE_KEY
    });
  }
});

app.post('/resend-verification', async (req, res) => {
  const email = normalizeEmail(req.body.email);

  if (!email) {
    return res.render('verify-failed', {
      message: 'Email address is missing. Please register or log in again to request a new verification link.'
    });
  }

  try {
    const userResult = await pool.query(
      'SELECT email_verified FROM users WHERE email = $1',
      [email]
    );

    if (userResult.rows.length === 0) {
      return res.render('verify-failed', {
        message: 'No account was found for that email address.'
      });
    }

    if (userResult.rows[0].email_verified) {
      return res.render('verify-success', {
        email,
        message: '✅ This email is already verified. You can log in now.'
      });
    }

    await resendVerificationEmail(email);

    return res.render('verify-pending', {
      email,
      message: 'A new verification email has been sent. Please check your inbox and spam folder.'
    });
  } catch (err) {
    console.error('Resend verification error:', err.message);
    return res.render('verify-pending', {
      email,
      message: 'We could not resend the verification email right now. Please try again in a moment.'
    });
  }
});

app.get('/verify/:token', async (req, res) => {
  const { token } = req.params;

  try {
    const email = verifyToken(token);

    if (!email) {
      return res.render('verify-failed', { 
        message: 'Verification link is invalid or has expired. Please request a new one.' 
      });
    }

    const userResult = await pool.query(
      'SELECT id, email_verified FROM users WHERE email = $1',
      [email]
    );

    if (userResult.rows.length === 0) {
      return res.render('verify-failed', { 
        message: 'User account not found.' 
      });
    }

    const user = userResult.rows[0];

    if (user.email_verified) {
      return res.render('verify-success', { 
        email,
        message: '✅ This email was already verified.'
      });
    }

    await markEmailAsVerified(email);

    res.render('verify-success', { email });

  } catch (err) {
    console.error('Verification error:', err.message);
    res.render('verify-failed', { 
      message: 'Something went wrong during verification. Please try again.' 
    });
  }
});

app.get('/login', (req, res) => {
  if (req.session.userId) return res.redirect('/dashboard');

  res.render('login', {
    error: null,
    lockMessage: null,
    attempts: 0,
    formData: {},
    recaptchaSiteKey: RECAPTCHA_SITE_KEY
  });
});

app.get('/forgot-password', (req, res) => {
  if (req.session.userId) return res.redirect('/dashboard');

  res.render('forgot-password', {
    error: null,
    success: null,
    formData: {}
  });
});

app.post('/forgot-password', async (req, res) => {
  const { email } = req.body;
  const normalizedEmail = normalizeEmail(email);

  if (!normalizedEmail) {
    return res.render('forgot-password', {
      error: 'Please enter your email address.',
      success: null,
      formData: { email: normalizedEmail }
    });
  }

  try {
    const userResult = await pool.query(
      'SELECT id FROM users WHERE email = $1',
      [normalizedEmail]
    );

    if (userResult.rows.length > 0) {
      const resetToken = generatePasswordResetToken(normalizedEmail);
      await sendPasswordResetEmail(normalizedEmail, resetToken);
    }

    res.render('forgot-password', {
      error: null,
      success: 'If an account exists for that email, you will receive a password reset link shortly.',
      formData: { email: normalizedEmail }
    });
  } catch (err) {
    console.error('Forgot password error:', err.message);
    res.render('forgot-password', {
      error: 'Unable to send reset email. Please try again later.',
      success: null,
      formData: { email: normalizedEmail }
    });
  }
});

app.get('/reset-password/:token', (req, res) => {
  const { token } = req.params;
  const email = verifyPasswordResetToken(token);

  if (!email) {
    return res.render('forgot-password', {
      error: 'Reset link is invalid or has expired. Please request a new one.',
      success: null,
      formData: {}
    });
  }

  res.render('reset-password', {
    error: null,
    formData: { email },
    token
  });
});

app.post('/reset-password', async (req, res) => {
  const { token, password, confirmPassword } = req.body;
  const email = token ? verifyPasswordResetToken(token) : null;

  if (!email) {
    return res.render('forgot-password', {
      error: 'Reset link is invalid or has expired. Please request a new one.',
      success: null,
      formData: {}
    });
  }

  if (!password || !confirmPassword) {
    return res.render('reset-password', {
      error: 'Please enter and confirm your new password.',
      formData: { email },
      token
    });
  }

  if (password !== confirmPassword) {
    return res.render('reset-password', {
      error: 'Passwords do not match.',
      formData: { email },
      token
    });
  }

  const validationError = validatePassword(password);
  if (validationError) {
    return res.render('reset-password', {
      error: validationError,
      formData: { email },
      token
    });
  }

  try {
    const userResult = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (userResult.rows.length === 0) {
      return res.render('reset-password', {
        error: 'User not found.',
        formData: { email },
        token
      });
    }
    const userId = userResult.rows[0].id;

    const historyResult = await pool.query(
      'SELECT hashed_password FROM password_history WHERE user_id = $1 ORDER BY changed_at DESC LIMIT 5',
      [userId]
    );

    for (const row of historyResult.rows) {
      const isMatch = await bcrypt.compare(password, row.hashed_password);
      if (isMatch) {
        return res.render('reset-password', {
          error: 'You cannot reuse a recent password. Please choose a new one.',
          formData: { email },
          token
        });
      }
    }

    const passwordHash = await bcrypt.hash(password, 12);
    await pool.query(
      'UPDATE users SET password_hash = $1, email_verified = true, password_changed_at = NOW(), updated_at = NOW() WHERE email = $2',
      [passwordHash, email]
    );

    await pool.query(
      'INSERT INTO password_history (user_id, hashed_password) VALUES ($1, $2)',
      [userId, passwordHash]
    );

    res.render('reset-success', { email });
  } catch (err) {
    console.error('Reset password error:', err.message);
    res.render('reset-password', {
      error: 'Unable to reset password. Please try again later.',
      formData: { email },
      token
    });
  }
});

app.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const normalizedEmail = normalizeEmail(email);
  const ip = req.ip;

  // const captchaToken = req.body['g-recaptcha-response'];

  // if (!captchaToken) {
  //   return res.render('login', {
  //     error: 'Please complete the CAPTCHA.',
  //     lockMessage: null,
  //     attempts: 0,
  //     formData: { email: normalizedEmail },
  //     recaptchaSiteKey: RECAPTCHA_SITE_KEY
  //   });
  // }

  // const captchaResult = await verifyCaptcha(captchaToken);

  // if (captchaResult.serviceError) {
  //   return res.render('login', {
  //     error: 'CAPTCHA service is temporarily unavailable. Please try again.',
  //     lockMessage: null,
  //     attempts: 0,
  //     formData: { email: normalizedEmail },
  //     recaptchaSiteKey: RECAPTCHA_SITE_KEY
  //   });
  // }

  // if (!captchaResult.ok) {
  //   return res.render('login', {
  //     error: 'CAPTCHA verification failed. Please try again.',
  //     lockMessage: null,
  //     attempts: 0,
  //     formData: { email: normalizedEmail },
  //     recaptchaSiteKey: RECAPTCHA_SITE_KEY
  //   });
  // }

  if (!email || !password) {
    return res.render('login', {
      error: 'Please enter your email and password.',
      lockMessage: null,
      attempts: 0,
      formData: { email: normalizedEmail },
      recaptchaSiteKey: RECAPTCHA_SITE_KEY
    });
  }

  try {
    const lockedUntil = await isAccountLocked(normalizedEmail);

    if (lockedUntil) {
      const minutes = Math.ceil((new Date(lockedUntil) - new Date()) / 60000);
      return res.render('login', {
        error: null,
        lockMessage: `Account locked. Try again in ${minutes} minute(s).`,
        attempts: 5,
        formData: { email: normalizedEmail },
        recaptchaSiteKey: RECAPTCHA_SITE_KEY
      });
    }

    const result = await pool.query(
      'SELECT id, password_hash, email_verified FROM users WHERE email = $1',
      [normalizedEmail]
    );

    const user = result.rows[0];

    const passwordMatch = user
      ? await bcrypt.compare(password, user.password_hash)
      : false;

    if (!user || !passwordMatch) {
      await recordLoginAttempt(normalizedEmail, false, ip);

      const failCount = await countRecentFailedAttempts(normalizedEmail);

      if (failCount >= 5) {
        await lockAccount(normalizedEmail);
        return res.render('login', {
          error: null,
          lockMessage: 'Too many failed attempts. Account locked for 15 minutes.',
          attempts: 5,
          formData: { email: normalizedEmail },
          recaptchaSiteKey: RECAPTCHA_SITE_KEY
        });
      }

      return res.render('login', {
        error: `Invalid email or password. ${5 - failCount} attempt(s) remaining.`,
        lockMessage: null,
        attempts: failCount,
        formData: { email: normalizedEmail },
        recaptchaSiteKey: RECAPTCHA_SITE_KEY
      });
    }

    if (!user.email_verified) {
      return res.render('verify-pending', { 
        email: normalizedEmail,
        message: '⚠️ Please verify your email before logging in. Check your email for the verification link.',
        isLoginAttempt: true
      });
    }

    await recordLoginAttempt(normalizedEmail, true, ip);

    req.session.userId = user.id;
    req.session.email = normalizedEmail;

    res.redirect('/dashboard');

  } catch (err) {
    console.error('Login error:', err.message);
    res.render('login', {
      error: 'Something went wrong. Please try again.',
      lockMessage: null,
      attempts: 0,
      formData: { email: normalizedEmail },
      recaptchaSiteKey: RECAPTCHA_SITE_KEY
    });
  }
});

app.get('/dashboard', async (req, res) => {
  if (!req.session.userId) return res.redirect('/login');

  try {
    const result = await pool.query(
      `SELECT email, email_verified, created_at, password_changed_at
       FROM users
       WHERE id = $1`,
      [req.session.userId]
    );

    if (result.rows.length === 0) {
      req.session.destroy(() => {
        res.redirect('/login');
      });
      return;
    }

    res.render('dashboard', {
      user: result.rows[0]
    });
  } catch (err) {
    console.error('Dashboard error:', err.message);
    res.redirect('/login');
  }
});

app.get('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
