# Segment trie routing

The original implementation filtered every configured route on each request and sorted matching prefixes by descending path length. `originalMatch` in `server/src/algorithms/RouteTrie.js` preserves that literal-path implementation for comparison. It costs O(R × L + M log M) in the worst case with R routes, up to L characters per comparison and M matches. Temporary storage is O(M). Simple scans can be competitive on very small tables.

## Why a tree

A trie indexes whole path segments as edges. Repeated prefixes share branches. A lookup for `/gateway/user` can never select `/gateway/username`. Literal-only configurations use a direct traversal without allocating parameter captures. Dynamic configurations explore multiple matching branches. The server uses a fresh tree on the first request after a configuration snapshot changes. Configuration validation builds a separate tree before committing to detect ambiguous patterns.

```text
insert       validate the pattern and descend or create edges
             reject an existing terminal with the same structural pattern
match        visit literal, named and wildcard branches in that order
             remember the deepest matching terminal, keeping first on ties
             check enabled and method on the winner
update       build and validate a replacement, then publish atomically
delete       rebuild without the deleted ID
```

## Pattern contract

* Patterns begin with `/gateway/`, contain at least one segment and are at most 128 characters. Concrete request paths allow letters, digits, hyphens and underscores with an optional trailing slash and maximum 256 characters. The router inspects the raw path before the query. Encoded separators, percent escapes in path segments, dot segments and duplicate slashes are rejected as in Phase 1. Query values retain their original encoding and order.
* A literal is case sensitive. `:name` captures one nonempty segment. Names begin with a letter or underscore and cannot repeat in one pattern. A terminal `*` captures one or more remaining segments. Only a final star is valid.
* Longest pattern depth wins. Star counts as one edge. At equal depth the first differing edge wins in literal, parameter, star order. The winner owns the subtree even when disabled or method-restricted. The gateway returns 404 for a disabled winner and 405 with Allow for a denied method. It never retries a shorter public route.
* Patterns differing only in parameter names at the same terminal conflict, even if the method lists differ. Edit the existing method list. Query parameters never influence the route choice.
* Literal prefixes are replaced with the approved upstream path. Named captures are appended in declaration order followed by the wildcard or unmatched suffix. A trailing slash is preserved. No client value can replace the destination host or port.

For example, configure `/gateway/users/:id/orders` to target `/api/echo`. The request `/gateway/users/42/orders/open?sort=new` reaches `/api/echo/42/open?sort=new`. At equal depth `/gateway/users/me` outranks `/gateway/users/:id`, which outranks `/gateway/users/*`. The playground exposes capture fields. The simulator uses the literal value `example` for each capture. The fixed list mocks only implement their collection endpoints, so use echo to observe arbitrary suffixes.

## Costs and verification

Let S be the total pattern text size and L the concrete path length. Building the tree costs expected O(S) time and space for valid unique IDs under normal Map behavior. One insertion costs expected O(pattern length). Update and deletion rebuild in O(S), trading edit speed for simple, safe replacement. Literal lookup costs expected O(L) including string hashing. Pattern matching visits V compatible nodes, with V bounded by tree size. Ignoring bounded segment length it costs O(L + V) plus capture output. Literal/parameter overlap can branch exponentially with depth in a sufficiently large tree. Recursion and segment storage take O(L). The algorithm makes no constant-time lookup guarantee.

`server/tests/performance.test.js` exercises differential matching over 1,000 literal routes, ambiguity, captures, deletion, wildcard precedence, method and path boundaries. `server/tests/performance-api.test.js` verifies real forwarding of captured segments and dynamic insertions. The [comparisons](BENCHMARK_RESULTS.md) use synthetic literal tables up to 10,000 entries. The unchanged 64-route operational limit bounds administrative inputs and client tracking.
