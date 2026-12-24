# Energy, weight and timer reference

## Reading a day

| Display | Calculation |
| --- | --- |
| Intake | Food and supplement snapshots at logged portions. A missing log leaves the comparison blank. A logged zero counts as zero. |
| Resting | Simplified [Mifflin–St Jeor](https://pubmed.ncbi.nlm.nih.gov/2305711/) estimate saved with the chosen baseline. |
| Usual activity | Baseline minus resting. The profile multiplies unrounded resting energy by its selected activity factor. Both displayed totals round to whole kcal. |
| Estimated expenditure | Baseline plus extra activity. No separate digestion estimate or device data. |
| Energy balance | Intake minus expenditure. A negative value is an estimated deficit. An open diary may understate intake. |
| Remaining | Effective target minus intake. A negative number indicates intake over the target. |
| Daily target | The dated calorie budget after applicable schedules and optional exercise credit. The target is independent of the expenditure estimate. |

**Example.** A baseline of 2,300 kcal and 160 additional kcal give 2,460 estimated expenditure. At 2,100 intake, the estimated balance is −360. With a 2,000 base target and 50% credit, the budget is 2,080, so the diary is 20 over target. Nothing adjusts twice.

### Baselines and credit

Energy settings take effect on the selected date until another saved setting. **Keep current** preserves the dated source. **Use saved profile** stores a snapshot of the profile estimate on that date. **Turn estimate off** disables it. A later Goal Rate plan supplies its original maintenance baseline, independent of the goal deficit or surplus. Explicit dated sources take priority from their own date. Prior plans with only a saved total have no invented breakdown. Existing profiles without dated estimates are never projected backward. Energy and target history can retain derived estimates after clearing current profile settings.

**Already in usual activity** keeps an activity record without adding calories. Choose **Extra** only for additional energy beyond the baseline, excluding the resting component of the same time period. Check for duplicate logs. Each accepted entry is counted once, and a stale submission cannot replay the same change.

Credit is zero by default. On a base day, multiply the sum of extra activity by the saved percentage and round once. Apply this once to the existing base target, including any Goal Rate adjustment. Fixed grams remain fixed and macro ratios rescale. Explicit date overrides (including Base), scheduled day types, adaptive targets and incompatible energy or ratio limits suppress credit. Editing a past activity recalculates that day's displayed estimates and credit. It never edits the stored base goal.

## Weight and projection

The saved plan starts at its original weight. Each calendar day adds the signed kg/week rate divided by seven. The last day clamps to the goal, then the forecast stops. A maintenance rate gives a flat line. A new plan starts its own segment. Ending or replacing a plan stops the prior path. A later weigh-in can update progress without rewriting the line or changing the budget. The forecast is a constant-rate illustration. It does not model daily calorie cycling or guarantee an outcome.

Actual weights are recorded observations. The seven-day mean uses at least two weigh-ins in the current and preceding six calendar days, including earlier dates just outside the selected range. Missing days stay blank. **Complete days only** filters both observations and endpoints. The saved path and seven-day weight mean keep their own time scales in custom charts. kg and lb display use the profile units. Downloads retain kg.

## Adaptive maintenance

Use **Targets → Adaptive maintenance** or **Diary → Energy → Adaptive maintenance**. The previous 28 dates exclude the selected day. Each must be marked complete with positive intake from food, and each consecutive seven-day block needs three distinct measured weights. The view shows coverage even when no estimate is available. The dashboard completeness toggle does not relax these requirements.

1. For each measured weight, use its calendar index from 0 to 27 as x and kilograms as y. Estimate the daily slope by ordinary least squares, dividing the sum of centered x times centered y by the sum of squared centered x.
2. Compute mean daily intake minus 7,700 times the slope. Round once to kcal/day. Activity during this period is already implicit. Compare this with the saved profile estimate.
3. Repeat the calculation using the difference between first and last week mean weights divided by the difference in mean observation dates. This sensitivity check shows how much endpoint choice matters. It cannot establish statistical confidence.
4. Applying requires an explicit eligibility acknowledgment and confirmation. The server recomputes the evidence and rejects stale reviews, altered suggestions and ineligible inputs. Applying replaces the base from the selected day until the next dated target, ending any Goal Rate for this period. Ratios rescale. Other goals and schedules remain. The all-in target disables exercise credit. Expenditure still follows the dated baseline, with the saved profile snapshot as fallback when no source has been chosen. In **Targets**, select **Return to manual targets** and save to end adaptive mode.

These are product limits for an approximate comparison. Review requires an adult profile aged 20–78, current and observed BMI of at least 18.5, a base day through the present, and a result at or above both 1,500 kcal and estimated resting energy. It must be within 20% and 500 kcal of the profile estimate. We withhold suggestions if the two methods differ by more than 200 kcal/day, a weight differs from the fitted line by over 5% of mean weight, or the weekly trend exceeds the smaller of 2 lb and 1% of mean weight. No future observations are inferred. A missing or unsuitable profile, incomplete diary or large fluctuations can prevent a comparison.

This planning heuristic has no clinical validation. Water shifts, measurement noise, changes in routine and intake errors can dominate short windows. Weight change is dynamic and its energy cost varies. See [Hall and Chow on uncertainty in longitudinal estimates](https://pubmed.ncbi.nlm.nih.gov/21562087/) and [Hall et al. on dynamic weight change](https://pubmed.ncbi.nlm.nih.gov/21872751/). Do not use the calculator during pregnancy, nursing or when nutrition requires supervision. Consult a qualified professional for individual guidance. [NIDDK planner scope](https://www.niddk.nih.gov/bwp)

## Optional timer

The timer records UTC millisecond instants. Starting or stopping uses the server clock. Reload or refresh to see a change from another device. An open timer view also checks periodically. Edit times in the device's local zone. The browser resolves ambiguous repeated daylight-saving times to its default occurrence for a new manual entry. Nonexistent local times are rejected. Unchanged values preserve the original instant.

Intervals can touch but cannot overlap. A single running interval is allowed per account. A stop, correction or deletion from an older view requires a refresh. Daily hours sum completed durations on the recorded end date using the offset at completion. Crossing midnight changes neither elapsed time nor the number of records. CSV includes UTC intervals. JSON includes each interval's instants and offset in minutes east of UTC. Active timers remain in encrypted snapshots. DoDiet sets no fasting goals or rewards.

## Android and wearables

**Recommendation.** Keep manual logging available. If device import becomes worthwhile, prototype a small, optional, read-only Android companion. The documented Android SDK requires a native client, manifest permissions and an Android activity. The current browser PWA has no direct access to those SDK calls. This is an architectural inference from the [Health Connect setup guide](https://developer.android.com/health-and-fitness/health-connect/get-started).

* Check `HealthConnectClient.getSdkStatus` on each device before offering an import. Google documents Android 9 or later with Play services, a separate provider before Android 14 and system integration from Android 14. Devices without the provider or Play services need manual entry. [Availability](https://developer.android.com/health-and-fitness/health-connect/availability)
* Start with foreground, per-type consent for weight and a review screen bound to one signed-in account. Show dates, units, source and conflicts before saving. Respect revoked access, deletions and account changes. Keep an idempotent source record mapping. Avoid broad history, background and write permissions by default.
* Prefer a wearable's existing phone sync into Health Connect. Use aggregate reads for cumulative steps across providers. Never add total calories to a baseline or count active calories alongside the same exercise. A direct Wear OS integration would be a distinct native project. [Health Connect reading guidance](https://developer.android.com/health-and-fitness/health-connect/read-data) and [Wear OS Health Services](https://developer.android.com/health-and-fitness/health-services)

This release contains no wearable import, new permission request or external health data service.
