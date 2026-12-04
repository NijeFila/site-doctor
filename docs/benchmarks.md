# Benchmarks

Measured on 4 December 2026 with Site Doctor 1.0.0 on one development machine: Node 24.13.0,
AMD Ryzen 7 6800H (16 threads), Windows 11, x64. Numbers on other machines will differ; the
point is the order of magnitude and where the time goes.

## Engine and local tools

`node bench/run.mjs` (after `pnpm build`). The scans use a network adapter that answers
immediately, so these figures are Site Doctor's own processing time: parsing HTML, robots.txt
and DNS data, running the checks and rendering the texts.

| Task                                       | Runs | Median   | 95th percentile |
| ------------------------------------------ | ---- | -------- | --------------- |
| Website scan, all checks, instant network  | 50   | 2.1 ms   | 3.4 ms          |
| Email-domain scan, instant network         | 50   | 0.4 ms   | 0.7 ms          |
| Snapshot, 4 pages, instant network         | 50   | 2.5 ms   | 3.6 ms          |
| Snapshot comparison                        | 200  | 0.0 ms   | 0.1 ms          |
| Header analysis, 12 hops                   | 500  | 0.1 ms   | 0.1 ms          |
| DMARC report, 1 000 records (5 KiB gzip)   | 50   | 47.1 ms  | 55.7 ms         |
| DMARC report, 20 000 records (79 KiB gzip) | 10   | 931.4 ms | 987.5 ms        |

Most DMARC time is XML parsing. A large organisation's daily report from one receiver
usually has hundreds of records, not tens of thousands.

## Real scans

Three CLI runs each against `example.com` from a home internet connection, measured as wall
time of the whole process (Node start-up included):

| Scan                    | Runs | Times            |
| ----------------------- | ---- | ---------------- |
| Website, 51 checks      | 3    | 780, 865, 890 ms |
| Email domain, 14 checks | 3    | 694, 771, 793 ms |

The report of one such website scan records 366 ms between start and finish; the rest is
process start-up and module loading. Real sites take longer: time is dominated by the slowest
response (a slow server, a registry's RDAP service, a resolver that needs a retry), and checks
run six at a time, each limited to 30 seconds, the whole scan to 60.

## Web interface size

Production build of `packages/web`:

| File                                                    | Size   | gzip   |
| ------------------------------------------------------- | ------ | ------ |
| Application JavaScript                                  | 107 KB | 34 KB  |
| CSS                                                     | 12 KB  | 3 KB   |
| Email tools (loaded only on the header and DMARC pages) | 373 KB | 151 KB |

The email tools chunk is large because it contains the Public Suffix List (for DKIM and SPF
alignment against the organisational domain) and the XML parser.
