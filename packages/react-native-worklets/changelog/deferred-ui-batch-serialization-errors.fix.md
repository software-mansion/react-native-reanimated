Isolate per-job serialization errors in `flushUIQueue()` so one failing job rejects its Promise without discarding unrelated queued UI jobs.
