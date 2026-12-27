# CI

CI is `.github/workflows/ci.yml`. Its jobs run on one self-hosted runner, **moeserver**, a
computer on our own network, so CI costs no GitHub Actions minutes. The runner takes one job at
a time, and its job hooks take moeserver's shared lock for the whole job, so CI never overlaps a
`remote` run. While a CI job waits for that lock, it asks new `remote` runs to let it go first.
CodeQL runs separately on GitHub-hosted runners and analyzes GitHub Actions, JavaScript/TypeScript,
and Python on pull requests, pushes to `main`, and weekly.

`ci-ok` is the one check that sums up a run. Pull requests and merges to main run only the jobs
for the areas they touch; manual runs, the weekly run and any change to `ci.yml` run everything.

## Security: this runner is only safe while the repository stays private

The runner runs every job as moeserver's everyday user, which can become root there (passwordless
sudo, the docker group). So any job, and any npm or pip package a job installs, can take over
moeserver. Today the risk is contained because:

- the repository is private, has no forks, and only our own team pushes to it;
- moeserver holds no SSH private keys and none of the user's photos.

**Firm condition:** before the repository goes public, or anyone outside the team gets access
(a collaborator, a fork, an outside contributor, a GitHub App that can push), pull-request jobs
must move off this runner first. Either:

1. run pull-request jobs on GitHub-hosted runners again (`runs-on: ubuntu-24.04`), or
2. run each job in a throwaway container or virtual machine that is deleted afterwards and has no
   sudo, no docker socket and no access to the rest of moeserver.

Until one of these is in place, do not make the repository public, add outside collaborators,
or allow forks. A separate unprivileged runner account (no sudo, no docker group) lowers the
risk but does not meet this condition on its own.
