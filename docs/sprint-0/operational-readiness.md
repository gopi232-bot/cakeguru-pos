# Cloud, capacity, hardware and integration readiness

Date: 29 October 2026. Prepared inputs checklist; no accounts, cloud services or provider messages have been created.

User decision: develop/test locally now and defer cloud provider, budget and provisioning. The cloud questionnaire below is retained for a later release phase and is not a blocker to local work. Use isolated PostgreSQL/API/worker and private local-storage adapter with provider mocks initially. Local execution does not prove future cloud outage/failover behavior.

## Cloud decision package

Baseline design is private PostgreSQL + API/worker compute + private object storage + HTTPS ingress. AWS remains an unselected reference. Provider choice, region and actual monthly budget are required before cost comparison or provisioning. Do not reuse a temporary demonstration tunnel as the production architecture.

| Input | Status / owner |
|---|---|
| Cloud provider/account owner and billing contact | Awaiting business owner |
| Monthly budget and approved availability tradeoff | Awaiting business owner |
| India region / backup geography | Awaiting business owner/platform owner |
| Domain/DNS ownership | Awaiting business owner; no credentials in documents |
| Production/staging data isolation | Proposed separate DB/storage/secrets |
| Support owner and escalation contact | Awaiting named people |
| Recovery/availability objectives | Proposed in architecture; not accepted or tested |
| Internet-loss behavior | Cloud-dependent by baseline; offline selling requirement unresolved |

Estimate costs after budget/provider selection: ingress/load balancer, compute replicas, workers, DB primary/standby, storage/IOPS, backup/PITR, object versions, egress/NAT, logs/metrics, DNS/domain and third-party messaging/payment charges. Include a lower-cost staging footprint and spending alerts. This discovery has not produced a hosting price quotation.

## Workload questionnaire and initial model

Actual counts and peaks are unknown. Do not substitute number of user accounts for simultaneously active tills.

| Variable | Required value |
|---|---|
| Active tills per shop and concurrent cashier stations | Pending |
| Peak bills/minute, items/bill and payment split frequency | Pending |
| Public-shop orders/minute and browsing sessions | Pending |
| Cakes/day, media/order and maximum media size | Pending |
| Production batches/dispatches/day | Pending |
| Report/export periods, recipients and peak schedules | Pending |
| Historical years to migrate and retention requirement | Pending |
| Primary/backup internet and typical latency at each branch | Pending |

Once supplied: bill completion rate = active tills × bills per till/minute ÷ 60. Measure API requests per bill independently, then add browsing, kitchen/cashier polling, provider callbacks and reports. Test peak and synchronized bursts plus twice expected arrival rate; do not infer system capacity from this formula. The current two-order dataset must be expanded synthetically for load testing.

## Device/printer checklist

For each shop and kitchen, record quantities, model/OS/browser, network type and responsible operator. Required: counter screen, cashier screen, icing screen, supervisor screen, receipt printer model/interface/paper width, label printer model/interface/label dimensions, A4 printer if used, backup internet and UPS/power recovery. Barcode scanner is optional until confirmed.

Validate receipt layout, tax fields, split payment/change, advance receipt and reprint marking on real hardware. Validate product/batch/expiry/source/destination on labels with readable text and scannable identifier if required. Document whether browser printing is sufficient or a reviewed local print bridge is needed; do not assume silent printing works from a cloud website.

## Integration setup

| Integration | Required readiness evidence | Status |
|---|---|---|
| Razorpay | Merchant owner, sandbox access, webhook configuration, signature/event fixtures, receipt reconciliation policy | Not verified |
| WhatsApp Cloud API | Business owner, phone registration, approved templates/language, opt-in text, advance receipt link/media choice | Not verified |
| SMTP | Sender ownership, authenticated test recipient/send, bounce/failure monitoring | Not verified |
| Object storage | Private access, upload verification, authorized reads, lifecycle/versioning/restore procedure | Design only |
| Monitoring | Alert channels/recipients, support rotation, thresholds | Design only |

Never paste API keys, OTPs or passwords into this report or chat. Use the selected secret-management and account-access process once the cloud provider/owners are agreed. No provider call or external message is required for read-only Sprint 0 discovery.

## Source control and environment prerequisites

No Git repository was found. Before implementation: agree remote owner/private repository; review current exclusions (data/ and node_modules/ are ignored); add appropriate environment/credential/generated-artifact exclusions; scan staged files before the first commit; preserve existing source with a recoverable baseline. Do not stage database files, data/first-sign-in.txt, logs, credential files or temporary media.

Pin a supported Node runtime for reproducibility after platform review. Define local PostgreSQL version matching staging, isolated test databases, provider mocks and seeded synthetic fixtures. Initial discovery does not certify the currently installed runtime for production.
