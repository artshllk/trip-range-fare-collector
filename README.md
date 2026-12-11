# Trip Range fare collector

Trip Range uses cached Aviasales Data API results to date the itineraries shown on its website. This worker runs in two UTC slots each day, at 04:17 and 16:17. Each slot takes departure cities and months in order of their oldest successful collection and finishes within three and a half hours of the slot time; whatever is left goes first next time. A city and month that fails in two runs in a row waits its turn from the back and is named in the run summary until it succeeds. It reads exact itineraries and looks up observation timestamps for matching dates, routes and prices. Completed pages are checkpointed in the project's private database.

The collection workflow runs on the default branch with the protected `collector` environment. A scheduler dispatches the AM or PM slot. GitHub also schedules a backup one hour later. Collection requires the repository variable `COLLECTION_ENABLED=true`. The optional `TURKEY_STUDY_START` variable enables seven evenings of airport-level coverage measurements from a UTC date in YYYY-MM-DD format.

The optional `BERGAMO_STUDY_START` date enables seven PM slots for BGY ↔ ZRH, GVA and BSL after the Turkey window. A route gets duration-specific requests only after the timestamped response supplies both actual airport codes. The pilot uses the existing admission and reporting functions after migration 0014. Its provider window is two minutes per evening and caps at 180 requests, including pagination. Only counts and status appear in workflow logs.


Run `npm ci --ignore-scripts` and `npm test` to exercise the worker with synthetic fixtures. Pull requests run these checks without provider or database credentials. Workflow output contains counts, durations and fixed statuses. Fare responses go directly to private storage.

[Aviasales Data API](https://support.travelpayouts.com/hc/en-us/articles/203956163-Aviasales-Data-API) · [Provider rate limits](https://support.travelpayouts.com/hc/en-us/articles/4402565416594-API-rate-limits)

The final step publishes the planner files in one private database transaction. It runs on a duplicate dispatch as well, so a missed publication can be retried without another fare collection. The dedicated publisher login can execute two fixed database functions. It cannot read raw provider responses or write directly to tables. The runner receives the small set of eligible receipt candidates and approved cost inputs in memory. It prints publication status and a file count. The ECB daily reference feed supplies exchange rates. Approved room and cost records stay in private storage.
