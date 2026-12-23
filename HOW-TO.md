# How to

## Where the game is

https://ilovetraffic1969.github.io/traffic-engineer-simulator-2027/

## Publish an update

Tell Claude "publish it". Claude runs the tests, uploads the change and checks
that the live page updated. Every upload to the `main` branch publishes itself,
usually within a few minutes. If a test fails, the old version stays up.

To watch it happen, open the repository's **Actions** tab. A green check means
the update is live.

## Undo a bad update

Tell Claude "undo the last update". Claude adds a new change that reverses the
bad one, so nothing is lost from the history, and the previous version goes live
again.

## Keep personal details out

The repository and the game are both public, and old versions stay visible in
the history. Do not put names, email addresses or other personal details in any
file.
