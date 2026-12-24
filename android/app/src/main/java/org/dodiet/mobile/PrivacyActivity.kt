package org.dodiet.mobile

import android.app.Activity
import android.os.Bundle
import android.widget.*

class PrivacyActivity: Activity() {
    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        setContentView(ScrollView(this).apply {
            setPadding(44,120,44,120)
            addView(TextView(context).apply {
                textSize=17f
                text="""DoDiet   /   Health privacy

Pair this Android profile only to your own private diary. Connecting alone does not transfer health records.

When you approve imports, DoDiet uses the selected Health Connect readings, record identifiers, times and source app names to show your measurements, exercise, energy and sleep history. These go over HTTPS to your private DoDiet server and its encrypted backups. No ads or data brokers.

Approved exports copy selected manual diary data into Health Connect, where other apps with permission may read it. Sync can update or remove DoDiet’s own copies. Background and older readings require additional permission.

Review access in Android’s Health Connect settings. Disable sync on Device. To remove imports first select Clear imports in Connected devices, then revoke. To remove local exports use Health Connect’s data controls. Previously saved private backups or other apps may retain copies.

Offline entries stay on this phone until you sync them. Widget numbers are optional and visible to anyone with home screen access. Reminders use a private message. Contact your private diary administrator about access or recovery."""
            })
        })
    }
}
