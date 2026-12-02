# Demo script — "Share Live Proof of Value with Your Clients" (6–8 min)

**Setup**

1. Run `npm run dev` (the browser opens automatically) and click **Northstar Enterprises**. The sign-in screen shows the JWT being minted: `sub` = the user's email, plus `client name`.
2. Switch users from the sign-in page, or with **⌥1–⌥5** on any page. Press **⌥P** to open demo controls: the talk track per customer and **Under the hood**, which shows the live JWT claims.

| # | Persona | Do | Say |
|---|---|---|---|
| 1 | Northstar (⌥1) | Value Intelligence dashboard → **Value Realization by Engagement** | Operational Transformation has collapsed to ~8% while Technology Modernization holds near 88%. **"Give clients transparent, ongoing visibility into the business value you're delivering."** Note the locked Premium benchmarks: an upgrade opportunity. |
| 2 | Vantage (⌥4) | Show the JWT in the console or **Under the hood** → jwt.io: new `sub`, `client name = Vantage Group`. Every engagement is improving | **"Securely personalize analytics for every customer and monetize advanced insights."** |
| 3 | Vantage | Select **Supply Chain Optimization** in the dashboard → *Explore Transportation Optimization & Savings* (or the yellow card) | Realized savings rising, freight cost falling. **"Connect strategic consulting outcomes to measurable operational results."** |
| 4 | Vantage | Drill from **Invoice Status Breakdown** into the invoice and shipment details | **"Let clients move from high-level insights to the actual transactions behind them."** |
| 5 | Meridian (⌥3) | **Engagement Health by Initiative**: ERP Implementation | **"Help clients identify issues before they undermine expected business outcomes."** |
| 6 | Northstar (⌥1) | Top bar → **AI Usage**: MuleSoft flow → cards (AI spend **126%** of budget) → *AI spend vs budget by engagement* (Operational Transformation **144%**). Then ask it three ways: **Pulse Agent** (pick *AI usage*) "Which AI application is driving my AI token spend?", the **Data Agent** bubble "Which engagement is over its AI budget?" (it offers *Schedule a review*), and **Tableau Agent** on the dashboard | The engagement whose value collapsed is also the one burning AI budget. **"Measure the AI you deliver like every other outcome: tokens, cost, budget and hours saved, in one governed place."** |
| 7 | Close | Crestline (⌥2) shows Premium benchmarks; Standard clients see the upgrade card. Optional: Crestline's **AI Usage**, where moving copilot traffic to a smaller model halved cost per 1M tokens | **"Turn services delivered into value demonstrated."** |

**Optional: Helix (⌥5).** Four months of history, with an early-stage banner. Pulse shows no prior-year comparison because none exists, and nothing is invented.

**Proof points if asked**

- Try opening `/transportation` as anyone but Vantage. The portal refuses it, the API returns 403 with no URL and no token, and Tableau permissions would refuse it too.
- The JWT is signed server-side. The secret never reaches the browser.
- Row filtering happens inside Tableau. The portal never passes a client filter.
- AI Usage is row-level secured like everything else. Sam (Operations only) sees two Northstar engagements, and Maya sees only Digital Transformation.
- The AI token data is sample data shaped like daily MuleSoft snapshots of each provider's usage API. The connectors aren't live, and the model prices are illustrative.
- Pulse uses an LLM to word its answers, but the insights are deterministic and Pulse AI is unmetered: no tokens, no surprise cost. The Data Agent uses OpenAI and is metered by the model provider.
- The embedded dashboard signs in with a short-lived Connected App token. Tableau then sets a browser cookie that lasts 2 hours.
