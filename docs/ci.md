# CI

CI is `.github/workflows/ci.yml`. Every job runs on one self-hosted runner, **moeserver**, a
computer on our own network, so CI costs no GitHub Actions minutes. The runner takes one job at
a time, and its job hooks take moeserver's shared lock for the whole job, so CI never overlaps a
`remote` run. While a CI job waits for that lock, it asks new `remote` runs to let it go first.

`ci-ok` is the one check that sums up a run. Pull requests and merges to main run only the jobs
for the areas they touch; manual runs, the weekly run and any change to `ci.yml` run everything
(the real models have their own rule, below).

## The real models: once a day, and around every change to them

`models-smoke` reads one drawn label and makes one cutout with the real models. It needs over 2 GB of
memory, so it runs only:

- **once a day** at 06:17 UTC (01:17 in New York in winter, 02:17 in summer). On Mondays it is part of
  the weekly run; on the other days it runs alone. GitHub can start a timed run late.
  **CI/CD checks this run each morning** and reports any failure to the supervisor.
- **on merges that touch the models:** `bg_removal.py`, `model_*.py` and `text_read.py` in
  `backend/services`, `backend/requirements-server*`, or `ci.yml`. A push to main that isn't exactly
  one merge runs them too, as the change can't be told. Don't cancel such a run: the next merge
  won't repeat it. If one was cancelled, start a run with `models=true`.
- **in runs started by hand with `models=true`.** Do this before merging such a change, as every merge
  goes live at once and the run on the merge comes after that:
  `gh workflow run ci.yml --ref <branch> -f models=true`. It tests the branch as it is, with the
  branch's own `ci.yml`, so merge the current main into the branch first.

Every run's summary says "Real models (cutout, text): tested, passed" or "Real models: NOT RUN". A green
run that says NOT RUN, such as a batch started without `models=true`, is no test of the models. Tap to
choose and the inpainting model (LaMa) have no such test in CI; the clutter detector has its own job.

Nothing starts the run by hand for you: whoever merges checks that it was done. If another change breaks
the models by accident, the next daily run shows it, which can be after it went live. The model files
themselves are not in git: replacing one on moeserver starts nothing, so start a run with
`models=true` then too.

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
