# ClearWay

**Clean files before the freight lands.** ClearWay is a client portal and pre-clearance workspace for licensed customs brokers in Canada and the US. You send your client one link. They and their factory answer a few plain questions and upload the invoice, packing list and bill of lading. ClearWay reads the documents, compares every field, works out which rules apply to the product on that lane, estimates the landed cost and hands you a file ready to review.

ClearWay prepares; a licensed broker approves and files. It is not a filing system, and it never approves a tariff code on its own.

![Inbox](docs/screenshot.png)

## How it thinks: three layers

Compliance is decided at different levels, so ClearWay asks each question once, at the level where it belongs.

| Layer | Asked | Examples |
|---|---|---|
| **Importer account** | once per client | importer / business number, CARM security, US bond, power of attorney |
| **Product** | once per product, then reused | what it is, power, batteries, radio, children, food contact; approved tariff code and duty rate; certificates on file |
| **Supplier** | once per factory | country of origin, parts made elsewhere |
| **Shipment** | every time | quantities, value, terms, transhipment, samples or returns, the three documents |

When a product record is approved, a repeat shipment only needs its shipment questions and a document check. At export, the product facts and approved code are frozen into the file as a snapshot.

## Where AI fits, and where it stops

| Part | What it does | AI? |
|---|---|---|
| **Read** (`POST /api/dissect`) | Reads a description, spec sheet or photo and proposes product facts, each with evidence and a confidence. Suggests tariff headings to 6 digits at most. | Yes, when a model is configured. Otherwise keyword matching, labelled low confidence. |
| **Extract** (`POST /api/extract`) | Pulls fields out of invoices, packing lists and bills of lading. | CSV is read exactly with no model. PDFs and images use the model. |
| **Interview** (`engine.interview`) | Asks only the questions that are still unknown, the ones that decide the heading first, and says why each one matters. | No. Rules. |
| **Requirements, lane checks, cost** (`engine.requirements`, `laneChecks`, `landedCost`) | Turn facts plus origin, route and destination into requirements, free trade and surtax checks, value for duty, duty, taxes and fees. | No. Rules. |
| **Approval** | The full 10-digit code and the duty rate are approved by a named person, logged and reused. | Never. |

AI-proposed facts show as suggestions until someone confirms them. Every requirement and cost traces back to a fact and a rule.

## What's in the app

- **Landing page** (`/`): what it does for a brokerage.
- **Broker app** (`/app`):
  - **Inbox:** every file, its status (waiting, needs a fix, ready to review, exported) and what's next.
  - **File:** five tabs.
    - **Checks:** documents compared field by field, requirements for the destination, lane checks, a to-fix list with ready-to-send requests in English and 中文, and classification with approval.
    - **Documents:** uploads, extracted fields, certificates, the document pack (Canada Customs Invoice preview, entry data CSV).
    - **Product interview:** grouped by layer, with "what the answers decide" updating as you go.
    - **Route and cost:** landed cost per unit.
    - **Activity:** who did what, and when.
  - **Products:** one record per product, with approved codes per country and the shipments that used it.
  - **Requirements:** each rule with its agency, owner and source, and a feed of changes to review.
  - **Clients:** the account layer.
  - **Settings:** FX, US MPF bounds, contact shown to clients, model status, sample data, export.
- **Client and factory page** (`/c/:token`): mobile, English or 中文, no account. They answer questions, upload documents and certificates, and say which value is right when documents disagree. The factory link shows only factory questions and certificates. Clients see headings to 6 digits only.

![File checks](docs/shipment.png)

## Run it

Needs Node 18 or newer. No dependencies to install.

```bash
cp .env.example .env     # optional: configure a model
npm start                # http://localhost:3000
```

Open `/app` and choose **Try it with sample data** (stored in your browser only), or create a workspace (stored in `data/` on the server). Sample data has four files: a Bluetooth scale from China with document mismatches, a wooden puzzle from Vietnam that matches its approved product, a serum still waiting on documents and an exported file.

### Model (optional)

Set `LLM_PROVIDER` in `.env` to `anthropic`, `groq`, `ollama`, `openai` (any OpenAI-compatible server) or `none`. See `.env.example`. Without a model, ClearWay still works: keyword facts, exact CSV reading and all of the rules.

## Tests

```bash
npm test
```

- `test/engine.test.js` covers the rules engine: interview order, heading status, requirements, lane checks, Canada and US landed cost, document comparison.
- `test/server.test.js` covers CSV extraction and the sanitising of model output.

## Code map

| Path | What |
|---|---|
| `public/rules.js` | Requirements catalog (CA, US, EU, UK, CN) with agencies, owners and sources |
| `public/engine.js` | Shared rules engine: questions, interview, headings, requirements, lane checks, landed cost, document comparison, file status. Runs in the browser and in Node. |
| `public/app.js`, `app.html`, `app.css` | Broker app |
| `public/portal.js`, `portal.html` | Client and factory page |
| `server/server.js` | Accounts, workspaces, state |
| `server/v2.js` | AI read and extract, client links, portal API, uploads |
| `server/llm.js` | Model providers |

## Limits

Rates and rules change. Duty rates come from the broker at approval (one built-in example: Canada 8423.10.00.00 at 6.5%). US MPF bounds change every fiscal year and are entered in Settings. Surtaxes, Section 301 and 232 and de minimis rules are flagged for checking, not calculated from a live source. Estimates are for planning; duties are final when the entry is filed.

The product name is a placeholder: change `BRAND` in `public/engine.js` and the logo text in the HTML pages.

## License

MIT
