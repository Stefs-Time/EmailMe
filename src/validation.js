'use strict';
// Input schemas (zod). Every form and API body is parsed here before it reaches a service.
const { z } = require('zod');
const { ROLES } = require('./config');

const email = z.string({ error: 'Enter an email address' }).trim().toLowerCase().max(254, 'Email is too long')
  .pipe(z.email({ error: 'Enter a valid email address' }));
// NIST SP 800-63B: length over composition rules. 12 to 128 characters, anything allowed.
const newPassword = z.string({ error: 'Enter a password' }).min(12, 'Use at least 12 characters').max(128, 'Use 128 characters or fewer');

const schemas = {
  login: z.object({
    email,
    password: z.string({ error: 'Enter your password' }).min(1, 'Enter your password').max(128),
  }),
  changePassword: z.object({
    currentPassword: z.string({ error: 'Enter your current password' }).min(1, 'Enter your current password').max(128),
    password: newPassword,
    confirm: z.string().max(128),
  }).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'The two passwords don\'t match' })
    .refine((v) => v.password !== v.currentPassword, { path: ['password'], message: 'Choose a password you haven\'t used here' }),
  createUser: z.object({
    fullName: z.string({ error: 'Enter a name' }).trim().min(1, 'Enter a name').max(120, 'Use 120 characters or fewer'),
    email,
    role: z.enum(ROLES, { error: 'Choose a role' }),
    password: newPassword,
  }),
  updateUser: z.object({
    role: z.enum(ROLES, { error: 'Choose a role' }).optional(),
    isActive: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  }),
  resetPassword: z.object({ password: newPassword }),
  id: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
};

/** Returns { data } or { errors: { field: message } }. */
function validate(schema, input) {
  const result = schema.safeParse(input ?? {});
  if (result.success) return { data: result.data };
  const errors = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || '_form';
    if (!errors[key]) errors[key] = issue.message;
  }
  return { errors };
}

module.exports = { schemas, validate };
