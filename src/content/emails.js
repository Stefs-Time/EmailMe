'use strict';
// The words of every email the framework sends. Each builder returns a message for mail.queue(). Apps add their own
// here. Rules: plain South African English, no passwords or secrets ever, and say what to do if it wasn't expected.
const app = require('./app');

const when = new Intl.DateTimeFormat('en-ZA', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Johannesburg' });
const at = (d = new Date()) => `${when.format(d)} SAST`;

/** To a person an administrator has just added. The temporary password is given to them separately, never by email. */
function welcome({ user, actor, roleLabel, baseUrl }) {
  return {
    kind: 'user.welcome',
    to: user.email,
    subject: `Your ${app.name} account`,
    heading: `Welcome to ${app.name}`,
    paragraphs: [
      `Hello ${user.full_name}, ${actor.full_name} has given you an account as ${roleLabel}.`,
      'They will give you a temporary password separately. Sign in with your email address and that password, and you will be asked to choose your own.',
      'If you weren\'t expecting this, tell your organisation\'s administrator.',
    ],
    action: { label: 'Sign in', url: `${baseUrl}/login` },
  };
}

/** To a person whose password an administrator has reset. */
function passwordReset({ user, actor, baseUrl }) {
  return {
    kind: 'auth.password_reset',
    to: user.email,
    subject: `Your ${app.name} password was reset`,
    heading: 'Your password was reset',
    paragraphs: [
      `Hello ${user.full_name}, ${actor.full_name} set a temporary password for your account on ${at()}. You were signed out everywhere.`,
      'They will give you the temporary password separately. When you sign in with it, you will be asked to choose your own.',
      'If you didn\'t ask for this, tell your administrator straight away.',
    ],
    action: { label: 'Sign in', url: `${baseUrl}/login` },
  };
}

/** To a person who has just changed their own password. */
function passwordChanged({ user, baseUrl }) {
  return {
    kind: 'auth.password_changed',
    to: user.email,
    subject: `Your ${app.name} password was changed`,
    heading: 'Your password was changed',
    paragraphs: [
      `Hello ${user.full_name}, the password for your account was changed on ${at()}. Other devices were signed out.`,
      'If this wasn\'t you, ask your administrator to reset your password straight away.',
    ],
    action: { label: 'Sign in', url: `${baseUrl}/login` },
  };
}

/** Sent from the admin email page to check that email works end to end. */
function test({ user, baseUrl }) {
  return {
    kind: 'email.test',
    to: user.email,
    subject: `Test email from ${app.name}`,
    heading: 'Email is working',
    paragraphs: [
      `Hello ${user.full_name}, you asked ${app.name} to send a test email on ${at()}. If you can read this, email works.`,
    ],
    action: { label: 'Open the email page', url: `${baseUrl}/admin/email` },
  };
}

module.exports = { welcome, passwordReset, passwordChanged, test };
