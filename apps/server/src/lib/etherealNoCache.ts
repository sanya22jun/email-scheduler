// Must be imported before anything that loads nodemailer.
//
// nodemailer.createTestAccount() caches the first Ethereal account in memory and returns it to
// every later call in the same process (ETHEREAL_CACHE, read once when nodemailer loads,
// defaults to on). Provisioning needs a new account per sender, so switch the cache off.
process.env.ETHEREAL_CACHE = 'no';
