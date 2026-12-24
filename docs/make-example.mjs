// Builds the example report from invented data: node docs/make-example.mjs > docs/example.html
import { toHtml } from '../src/report.js';
const f = (severity, title, evidence) => ({ check: 'x', severity, title, evidence });
const w = (name, findings = [], blind = []) => ({ name, active: true, findings, blind, error: null });
process.stdout.write(toHtml([
  { name: 'Acme Dental (example)', error: null, workflows: [
    w('Appointment reminders', [f('high', 'Scheduled runs have stopped', 'Its schedule never leaves more than 1 day between runs, but the last recorded run was 6 days ago.')]),
    w('New patient to CRM', [f('high', '"Create contact" failed inside runs marked successful', '10 of 10 successful runs checked, latest 12 minutes ago (run 4821): 401 Unauthorized')]),
    w('Daily bookings'), w('Review requests')] },
  { name: 'Bright Studio (example)', error: null, workflows: [
    w('Invoice sync', [f('medium', 'Runs succeed but have stopped producing anything', 'The last 7 runs checked produced no items; earlier ones did. Runs end at "Get invoices" with no items.')]),
    w('Lead intake', [], ['Successful runs are not saved for this workflow, so silence and empty results cannot be judged.']), w('Slack digest')] },
], Date.UTC(2026, 11, 24, 8, 0)));
