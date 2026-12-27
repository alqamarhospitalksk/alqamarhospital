# CBC machine (MQ-24): connecting it to the hospital app

```
CBC machine  --network cable-->  Lab PC (connector)  --Wi-Fi / internet-->  Hospital app
192.168.22.11                    192.168.22.12                              "CBC machine" page
```

The hospital app is on the internet and cannot reach a machine inside the lab. A small program on the **lab PC**, the
connector, takes the results from the machine and passes them on. It starts by itself with Windows, needs nothing
installed, and keeps results safe on the PC while the internet is down.

## 1. Before you start

- The hospital app must be updated with this version.
- In the app, sign in as the lab and open **Test & Price Catalog**. The CBC test needs a result template. The ready-made
  **CBC (Complete Blood Count)** template has the same rows as the machine's own printout.

## 2. Lab PC: network cable

1. Connect the cable from the machine to the Ethernet port of the lab PC. Keep the PC on Wi-Fi for the internet.
2. Windows: **Settings > Network & internet > Ethernet > IP assignment > Edit > Manual > IPv4**:
   - IP address `192.168.22.12`, subnet mask `255.255.255.0`
   - Gateway and DNS: **leave empty**. With a gateway here, Windows may look for the internet on the machine's cable.
3. The Wi-Fi must not use addresses starting with `192.168.22.` as well.

## 3. CBC machine: LIS Setup

**Setup > Common > Machine Setup**: Local IP Address `192.168.22.11` (already done).

**Setup > Common > LIS Setup** (names may differ a little on your screen):

| Setting | Value |
|---|---|
| Server / LIS IP address | `192.168.22.12` (the lab PC, not the machine) |
| Port | `1001` |
| Protocol type | HL7 (shown as "HLM7") |
| ACK / answer | On, timeout 15 s |
| Automatic sending after a test, if there is such a choice | On |

Save, and restart the machine if it asks.

## 4. Lab PC: install the connector

1. On the lab PC, open the hospital app at its own web address (not a developer's `localhost`), sign in as the lab, and
   go to **CBC machine > Add machine**.
2. Press **Download setup.cmd**. The app's address and the key are already in the file. If the browser warns, choose Keep.
3. Double-click **setup.cmd** and allow it (if Windows warns: More info > Run anyway). It installs the connector, checks
   the cable and the Wi-Fi, and says whether the machine is connected.
4. Delete the file: it contains the key. Lost it, or a new PC? Press **New key** and download it again.

The **CBC machine** page now shows "Running", and under Connection "Machine connected". On the machine, the red cross on
the **LIS** icon should disappear.

## 5. Every day

1. Run the sample. Note its sample number (for example 3772) with the patient's name.
2. The result appears on the **CBC machine** page within seconds. Press **Assign to test** and choose the patient.
   (Or: Upload tests > Enter Results > **Fill from CBC machine**.)
3. Check the sample number and the values, then **Save Results**, and print.

Typing the patient's name or token on the machine makes the right result easier to find.

## If something is wrong

| What you see | What to do |
|---|---|
| "Not running" | Is the lab PC on, and on the internet? Otherwise press New key and run the new setup.cmd. |
| "Waiting for the machine" | Cable, machine switched on, IP addresses, and the IP and port in LIS Setup. |
| "Not understood" on a result | Open it with View and send the text shown to the developer. Also check that the protocol is HL7. |
| A value stays empty | The form says why: the machine gave no number (`***`), or a unit the app does not know. |
| "This receipt has no blood count test with a result template" | Add the CBC template to the test (step 1). |

The connector's diary is `C:\ProgramData\CbcConnector\connector.log` (administrators only). Messages wait in `queue`,
and the ones already sent stay in `sent` for 30 days. To remove it, as administrator in PowerShell:
`Unregister-ScheduledTask 'CBC machine connector'`, then delete `C:\Program Files\CbcConnector` and
`C:\ProgramData\CbcConnector`.

## USB instead of the cable?

Use the network cable. The connector does not read USB. The USB ports of such machines are usually for a printer,
scanner or memory stick, and what this machine sends over USB is not known. Only if the network cannot be used: find the
"LIS" or "communication" pages of the user manual and check whether they describe results over USB.
