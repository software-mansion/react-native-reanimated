Fixed memory growth in development builds with Bundle Mode, where loading a lazy chunk serialized a copy of the chunk for every Worker Runtime created so far, including destroyed ones.
