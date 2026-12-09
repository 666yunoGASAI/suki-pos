// Run every unit test as a device far from Manila, so "Philippine time" rules can't pass by accident.
process.env.TZ = 'America/Los_Angeles';
