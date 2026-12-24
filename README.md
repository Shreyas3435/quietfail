# quietfail

**Finds n8n workflows that look green but quietly stopped doing their job.**

n8n's error workflow tells you when a run crashes. It can't tell you about a run that never started, or one that "succeeded" while a step inside it failed. quietfail checks for those across all your clients' n8n instances and writes a report you can forward.

![Example report](docs/report.png)

## Try it

You need Node 20 or newer and an n8n API key with only the `workflow:list` and `execution:list` scopes (n8n → Settings → n8n API). There is nothing else to install.

```sh
git clone https://github.com/Shreyas3435/quietfail && cd quietfail
export QUIETFAIL_API_KEY=your-key
node src/cli.js --url https://n8n.example.com --html report.html
```

## What it finds

| Finding | What it means |
|---|---|
| Scheduled runs have stopped | The schedule should have fired by now and didn't |
| Active, but has no recorded runs | It is switched on but has never fired, as far as n8n's history shows |
| Step failed inside a successful run | A step set to "continue on error" failed, and n8n marked the run and the step as successful |
| Succeeds but produces nothing | Recent runs ended with no items, and earlier ones didn't |
| Switched off | It was running in production and is now inactive |
| Unusually quiet | An event-driven workflow has been silent for over 3 times its longest recent pause |
| Latest runs failed | Ordinary failures, listed so a clean report really means clean |

When it can't tell, because runs aren't saved, are redacted or are too large, it lists a **blind spot** instead of guessing.

## Many clients

Copy `quietfail.example.json` to `quietfail.json`. Keys stay in environment variables, never in the file.

```sh
node src/cli.js --config quietfail.json --html report.html
```

To be alerted, run it from cron and set `QUIETFAIL_NOTIFY_URL` to a Slack or Discord webhook. Only new problems are announced.

```cron
*/30 * * * * cd /opt/quietfail && . ./.env && node src/cli.js --config quietfail.json
```

In `.env`, write each line as `export NAME=value`. Exit codes: `0` fine, `1` something to fix now, `2` something could not be checked.

## Privacy

- It only sends `GET` requests to n8n, so it cannot change a workflow.
- Everything runs on your machine. There is no account and no telemetry.
- Run contents are read in memory and never stored. Reports hold workflow and step names plus one scrubbed line of error text. Scrubbing is best effort, so read a report before forwarding it.

## Limits

- Tested against n8n 2.50.19 (self-hosted). n8n Cloud and other versions are untested.
- It uses the longest normal gap in a schedule, so a Monday-to-Friday job that misses Tuesday is noticed after about three days. This avoids weekend false alarms.
- It looks inside the last 10 successful runs per workflow (`--sample` raises this to 50).
- AI Agent steps that swallow a tool's error and still answer normally are not detected.
- Error text is only trusted on steps set to continue on error, because many ordinary APIs return a field called `error`.

## Similar tools

[NoCrash](https://community.n8n.io/t/301392), [OpsVeritas](https://community.n8n.io/t/296590) and [PolarSentry](https://www.producthunt.com/products/polarsentry) cover similar ground and may suit you better. quietfail's angle is that it runs locally, needs no account and is a small amount of code you can read.

## Development

`npm test` runs the tests. There are no dependencies. MIT licensed. Not affiliated with n8n.
