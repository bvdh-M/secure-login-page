# Email Verification with JWT (No Database Needed)

## ✅ What's Been Added

Email verification using **JWT tokens** - no additional database table required!

### **How It Works**
1. User registers → Account created with `email_verified = false`
2. JWT token generated (signed, 2-minute expiry)
3. Verification email sent with token
4. User clicks link → Token is validated using JWT signature
5. Email marked as verified in database
6. User can now log in

### **Advantages Over Database Tokens**
- ✅ No new database table needed
- ✅ Tokens are self-contained (all data encoded in token)
- ✅ Cannot be forged (cryptographically signed)
- ✅ Automatically expire after 2 minutes
- ✅ Cleaner and simpler architecture

---

## 📋 Setup Steps

### **Step 1: Add Email Verification Column to Database**

Run this SQL command:
```sql
ALTER TABLE users ADD COLUMN email_verified BOOLEAN DEFAULT FALSE;
```

Or using psql:
```bash
psql -U postgres -d your_database -c "ALTER TABLE users ADD COLUMN email_verified BOOLEAN DEFAULT FALSE;"
```

### **Step 2: Update .env File**

Add these email configuration variables:
```env
JWT_SECRET=your-super-secret-jwt-key-change-this
EMAIL_USER=your_gmail@gmail.com
EMAIL_PASS=your_gmail_app_password
APP_URL=http://localhost:3000
```

**Generate a strong JWT_SECRET:**
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**Get Gmail App Password:**
1. Enable 2-Step Verification: https://myaccount.google.com/security
2. Get App Password: https://myaccount.google.com/apppasswords
3. Select "Mail" and "Windows Computer"
4. Google generates a 16-character password
5. Use that as your `EMAIL_PASS`

### **Step 3: Install Dependencies**

```bash
npm install
```

This installs `jsonwebtoken` package needed for JWT operations.

### **Step 4: Test It Out**

Start the server:
```bash
npm start
```

Visit `http://localhost:3000` and test the flow:
1. Click "Register"
2. Fill in registration form with valid email
3. Submit (you should receive verification email)
4. Click verification link in email
5. Email should be verified ✅
6. Try to login

---

## 🔐 How JWT Verification Works

### **Token Generation (Registration)**
```javascript
const token = jwt.sign(
  { email: user_email, type: 'email-verification' },
  JWT_SECRET,
  { expiresIn: '2m' }
);
```
- The token contains the email address
- Signed with your `JWT_SECRET`
- Expires in 2 minutes

### **Token Validation (Verification Route)**
```javascript
const email = jwt.verify(token, JWT_SECRET);
```
- Validates signature (proves it wasn't tampered with)
- Checks expiration (automatically returns null if expired)
- Returns the email address if valid

### **Why This is Secure**
- ❌ Invalid/expired tokens automatically fail verification
- ❌ Tokens can't be modified without knowing the secret
- ❌ No database lookups needed
- ✅ Stateless (scales better for large apps)

---

## 📧 Email Verification Flow

### **1. User Registration**
```
User fills form → CAPTCHA check → Create account (email_verified=false)
                                 → Generate JWT token → Send email → Show verify-pending page
```

### **2. User Clicks Email Link**
```
User clicks /verify/{JWT_TOKEN}
            ↓
    JWT token validated
            ↓
    Email found in database
            ↓
    Mark email_verified = true
            ↓
    Show success page → Auto-redirect to login
```

### **3. User Logs In**
```
Enter email/password → CAPTCHA → Validate password
                                ↓
                    Check email_verified?
                                ↓
                    YES → Create session → Redirect to dashboard
                    NO → Show "verify email first" message
```

---

## 🧪 Testing

### **Test Email Sending (Optional)**
Create `test-email.js`:
```javascript
require('dotenv').config();
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

transporter.sendMail({
  from: process.env.EMAIL_USER,
  to: 'your_email@example.com',
  subject: 'Test Email',
  text: 'Email configuration is working!'
}, (err, info) => {
  if (err) console.error('Error:', err.message);
  else console.log('✅ Email sent successfully!');
  process.exit(0);
});
```

Run: `node test-email.js`

### **Test JWT Tokens (Optional)**
Create `test-jwt.js`:
```javascript
const jwt = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET || 'test-secret';

// Generate token
const token = jwt.sign(
  { email: 'test@example.com', type: 'email-verification' },
  JWT_SECRET,
  { expiresIn: '2m' }
);

console.log('Token:', token);

// Verify token
try {
  const decoded = jwt.verify(token, JWT_SECRET);
  console.log('✅ Token valid. Email:', decoded.email);
} catch (err) {
  console.log('❌ Token invalid:', err.message);
}
```

Run: `node test-jwt.js`

---

## ⚙️ Configuration Details

### **JWT_SECRET (Important!)**
- Used to sign and verify tokens
- Must be **strong and secret**
- Never commit to git
- Generate with: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
- Changing this invalidates all existing tokens

### **EMAIL_USER & EMAIL_PASS**
- Gmail SMTP credentials
- Create App Password at: https://myaccount.google.com/apppasswords
- Rate limit: ~500 emails/day on free tier

### **APP_URL**
- Full URL where your app is hosted
- Used in verification email links
- Example: `http://localhost:3000` (dev) or `https://myapp.com` (prod)

---

## 🚀 Deployment Notes

### **For Production**
1. Change `APP_URL` to your domain: `https://yourdomain.com`
2. Generate strong `JWT_SECRET`
3. Keep all credentials in `.env` (never commit)
4. Use environment variables on production server
5. Set `NODE_ENV=production` in `.env`

### **Email Service Alternatives**
- **Gmail (Current)**: Easy but ~500/day limit, requires App Password
- **SendGrid**: Free tier has 100/day, good for production
- **Mailtrap**: Great for testing, shows all sent emails
- **AWS SES**: Scalable, pay-per-email

---

## 🔧 Troubleshooting

| Issue | Solution |
|-------|----------|
| "Email not received" | Check spam folder, verify `EMAIL_USER` and `EMAIL_PASS` |
| "Token verification failed" | Token expired (2-minute limit), request new email |
| "User not found" | User account was deleted, register again |
| "Email already verified" | Account already active, can log in normally |
| Email sending timeout | Check Gmail App Password is correct, firewall not blocking SMTP |

---

## 📊 Database Query to Check Verified Users

View all verified users:
```sql
SELECT email, email_verified, created_at FROM users WHERE email_verified = true;
```

View unverified users:
```sql
SELECT email, email_verified, created_at FROM users WHERE email_verified = false;
```

---

## 🎓 What You Learned

✅ JWT tokens for stateless verification  
✅ Email sending with Nodemailer  
✅ Combining multiple security features  
✅ User registration workflow  
✅ Token expiration and validation  

This implementation uses industry-standard practices and is ready for production!
