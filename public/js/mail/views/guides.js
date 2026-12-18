import { html, raw, mount } from '../ui.js';

// In-app user guides. Static, trusted content.
const G = {
  start: ['Getting started', raw(`
    <h2>Getting started with Axiom Mail</h2>
    <p>Axiom Mail is your complete email marketing system: it holds your <strong>contact database</strong>, sends your
    <strong>campaigns</strong> through your own email server, and automatically handles <strong>bounces, unsubscribes and consent</strong>.</p>
    <h3>Your first 15 minutes</h3>
    <ol>
      <li><strong>Settings</strong> (administrators): add your postal address, sender address and the bounce mailbox. Then open
        <a href="#/system">System health</a>: every critical check should be green.</li>
      <li><strong>Create lists</strong> under <a href="#/lists">Lists</a>, e.g. "Newsletter" or "Customers – Gauteng".</li>
      <li><strong>Import contacts</strong> from a CSV file under <a href="#/import">Import</a>. You see exactly what will happen before anything is saved.</li>
      <li><strong>Write a campaign</strong> under <a href="#/campaigns">Campaigns</a>, send yourself a test, then send or schedule it.</li>
      <li><strong>Watch the results</strong> on the campaign page: delivery, bounces, opens, clicks and unsubscribes.</li>
    </ol>
    <div class="tip"><strong>The golden rule:</strong> once someone unsubscribes, bounces permanently or complains, they are suppressed. No import,
    list change or campaign can email them again. Only an administrator can reactivate them, with documented new consent.</div>`)],
  importing: ['Importing contacts', raw(`
    <h2>Importing contacts from a spreadsheet</h2>
    <h3>1. Prepare the file</h3>
    <ul><li>Save it as <strong>CSV (UTF-8)</strong>. In Excel: <em>File → Save As → CSV UTF-8</em>.</li>
      <li>The first row must hold column names. One column must contain email addresses.</li>
      <li>Useful columns: <code>first_name</code>, <code>last_name</code>, <code>company</code>, <code>source</code>, <code>consent_method</code>, <code>consent_date</code> (YYYY-MM-DD or DD/MM/YYYY), <code>consent_purpose</code>.</li>
      <li>Any other column (e.g. <code>city</code>, <code>account_manager</code>) becomes a custom attribute you can use for personalisation, e.g. <code>{{ attribs.city }}</code> in a campaign.</li>
      <li><a href="/samples/contacts-template.csv" download>Download the template</a> to start from.</li></ul>
    <h3>2. Match columns</h3>
    <p>Axiom Mail guesses what each column is. Correct anything wrong, choose the lists, and set a <strong>consent basis</strong> for rows that have no consent column.</p>
    <h3>3. Review</h3>
    <p>Every row is checked and placed in one group:</p>
    <table class="table table-sm w-auto"><tbody>
      <tr><td><strong>New contact</strong></td><td>Will be created.</td></tr>
      <tr><td><strong>Existing – will be added to list(s)</strong></td><td>Already in the database; only joins the lists they have never been on. Their details and statuses are not changed.</td></tr>
      <tr><td><strong>Existing – no change</strong></td><td>Already on every selected list (or previously unsubscribed from it).</td></tr>
      <tr><td><strong>Suppressed – excluded</strong></td><td>Previously unsubscribed, bounced, complained or blocklisted. Never re-activated.</td></tr>
      <tr><td><strong>Invalid email / Duplicate in file / Invalid data</strong></td><td>Excluded. Download the rows, fix them, and import again.</td></tr>
      <tr><td><strong>No consent basis</strong></td><td>Excluded. Add a consent column or choose a default consent method.</td></tr></tbody></table>
    <h3>4. Import</h3><p>Click <em>Import</em>. Large files run in the background; you can leave the page. The result and a row-by-row report stay under <a href="#/imports">Import history</a>.</p>
    <div class="warn"><strong>Consent matters.</strong> Under POPIA, having someone's email address is not permission to market to them. Only choose a consent method you can prove.</div>`)],

  contacts: ['Contacts & statuses', raw(`
    <h2>Contacts and what each status means</h2>
    <p>Every contact has one clear status, worked out from their subscriptions, bounces and suppression record.</p>
    <table class="table table-sm"><thead><tr><th>Status</th><th>Meaning</th><th>Receives campaigns?</th></tr></thead><tbody>
      <tr><td><span class="status s-active">Active</span></td><td>Valid, subscribed contact.</td><td>Yes</td></tr>
      <tr><td><span class="status s-soft_bounced">Soft bounced</span></td><td>A temporary failure (mailbox full, server busy). Retried automatically; after the soft-bounce limit the contact is suppressed. A click clears the count.</td><td>Yes, until the limit</td></tr>
      <tr><td><span class="status s-unconfirmed">Unconfirmed</span></td><td>On a double opt-in list but has not clicked the confirmation link.</td><td>No</td></tr>
      <tr><td><span class="status s-pending_review">Pending review</span></td><td>Held because a server rejected mail for a policy/spam reason. A person must decide. See the <a href="#/review">Review queue</a>.</td><td>No</td></tr>
      <tr><td><span class="status s-hard_bounced">Hard bounced</span></td><td>The address does not exist. Suppressed.</td><td>No</td></tr>
      <tr><td><span class="status s-complaint">Complaint</span></td><td>The person marked an email as spam. Suppressed immediately.</td><td>No</td></tr>
      <tr><td><span class="status s-unsubscribed">Unsubscribed</span></td><td>Opted out. Suppressed from all marketing lists.</td><td>No</td></tr>
      <tr><td><span class="status s-blocklisted">Blocklisted</span></td><td>Suppressed manually.</td><td>No</td></tr>
      <tr><td><span class="status s-no_lists">No lists</span></td><td>Not on any list.</td><td>No</td></tr></tbody></table>
    <h3>Finding and sorting</h3>
    <p>Use the search box (email, name or company) and the filters for status, list, source and consent. Click any column heading to sort. Choose <em>Eligible to receive</em> to see exactly who your next campaign will reach.</p>
    <h3>Bulk actions</h3><p>Tick contacts to add them to or remove them from lists, unsubscribe or suppress them. People who once unsubscribed from a list are never re-added to it.</p>
    <h3>A contact's page</h3><p>Shows profile, lists, consent evidence, bounce details (with the mail server's reason) and a full history of every change.</p>`)],

  campaigns: ['Sending a campaign', raw(`
    <h2>Sending a campaign</h2>
    <ol>
      <li><a href="#/campaigns">Campaigns</a> → <strong>New campaign</strong>, then pick a starting design: a simple message, a marketing
        promotion, a new product release, "Are you still interested?", an introduction &amp; permission request, "Want to find out more?",
        a newsletter, an event invitation or a welcome email. Replace the [bracketed] text and add your images and links. <strong>Start from a sample</strong>
        above the builder swaps the design of an existing draft (Undo brings it back).</li>
      <li><strong>1 · Audience:</strong> tick one or more lists, and optionally a segment. The number of people who will actually receive it is shown
        underneath: suppressed, unsubscribed, unconfirmed and held contacts are left out automatically.</li>
      <li><strong>2 · Email:</strong> subject line, preview text (the grey text inboxes show after the subject) and the content, designed in the
        drag-and-drop <em>Builder</em> (see below). The sender comes from Settings; open <em>From</em> only to change it for this campaign.</li>
      <li><strong>3 · Review &amp; send:</strong> the checklist shows anything still missing; the preview shows the email exactly as recipients see it.</li>
      <li><strong>Personalise:</strong> click where the name should go (subject, preview text, a heading, text or button), then click a field
        button such as <em>First name</em>, <em>Full name</em> or <em>Company</em>. Your imported columns (e.g. <em>City</em>) appear as buttons too.
        Names are inserted with a fallback for contacts without one: <code>{{ first_name | "there" }}</code>. The preview shows real names.</li>
      <li>Check the <strong>preview</strong> on desktop and mobile, then <strong>Send test</strong> to yourself.</li>
      <li><strong>Send now</strong>, or <strong>Schedule</strong> for later. Changes save automatically while you type.</li>
    </ol>
    <p>Each person receives their own individual email; nobody sees other recipients. Every email includes your postal address, an unsubscribe
    link and the one-click unsubscribe header that Gmail, Yahoo and Outlook require.</p>
    <h3>The drag-and-drop builder</h3>
    <ul>
      <li><strong>Add:</strong> drag a block from <em>Blocks</em> onto the email. A green line shows where it will land. On a phone or with a
        keyboard, select a block in the email, then tap or press a block name to add the new one below it.</li>
      <li><strong>Edit:</strong> click into a heading, text or button and type. Select a block to change its colours, alignment, links,
        image, size and spacing in the panel on the right. Select words in a text block to make them bold, italic or a link.</li>
      <li><strong>Arrange:</strong> drag a block by its <i class="bi bi-grip-vertical"></i> handle, or use the arrows. Duplicate or delete it with the
        other buttons. <em>Undo</em> and <em>Redo</em> are above the email.</li>
      <li><strong>Two columns:</strong> drag blocks into each column. On phones the columns stack automatically.</li>
      <li><strong>Images</strong> are added by web address (https://…), for example from your website. Always give each image a
        short description for people who cannot see it.</li>
      <li>The builder warns you when text and background colours are hard to read, and the checklist warns about buttons without a link.</li>
    </ul>
    <h3>Images, segments, sign-up forms and Google Analytics</h3>
    <ul>
      <li><a href="#/images">Images</a>: upload logos and photos (drag and drop). They're resized and compressed for email automatically. In the builder, select an
        image block and press <em>Choose or upload an image</em>.</li>
      <li><a href="#/segments">Segments</a>: saved audiences such as "opened in the last 90 days and city is Durban". In a campaign, use
        <em>Narrow to a segment</em> to send only to people on the lists <strong>and</strong> in the segment.</li>
      <li><a href="#/forms">Sign-up forms</a>: a link and embed code for your website. Consent is recorded and double opt-in lists send a confirmation
        email. People who unsubscribed are never re-added.</li>
      <li>Google Analytics: links get UTM tags automatically, so visits from each campaign show up in Analytics. Rename or switch this off per
        campaign under <em>Tracking</em>; administrators set the defaults in Email settings → Sending.</li>
    </ul>
    <h3>Unsubscribe, preferences, "stay subscribed" and permission: handled by Axiom Mail</h3>
    <p>Select a button (or select words and press the link button) and choose where it goes: <em>Unsubscribe page</em>,
      <em>Manage preferences</em> (the person picks which lists to keep), <em>Stay subscribed</em> (for "Are you still interested?" emails),
      <em>Give permission</em> (the person agrees that you may email them; recorded as consent with the time and IP address) or <em>View in browser</em>. Axiom Mail creates each person's own link when it sends, so there is nothing to set up, and everything they do
      is recorded on the contact and in the campaign report. The footer of every email already links to Unsubscribe and Manage preferences.</p>
    <h3>Asking new contacts for permission</h3>
    <p>For people who aren't customers yet and haven't agreed to your emails (for example, business cards from an event), use the
      <strong>Introduction &amp; permission request</strong> sample. POPIA (s69) allows you to ask them <strong>once</strong>. Everyone who clicks
      <em>Yes, you may contact me</em> gets a consent record (method <em>Said yes to a permission email</em>); <em>No thanks</em> unsubscribes them for good.
      People who don't answer have <strong>not</strong> given consent: send later campaigns only to a <a href="#/segments">segment</a> with
      <em>Consent method</em> = <em>Permission email</em>. Axiom Mail never sends a second permission request to someone an earlier one reached.</p>
    <p><a href="#/usage">Mail usage</a> shows how many emails go through your SMTP server per day, this month and in the last hour.</p>
    <h3>While it sends</h3>
    <p>The campaign page updates every few seconds. You can <strong>pause</strong>, <strong>resume</strong> or <strong>cancel</strong>. If your email server
    stops accepting mail, sending pauses automatically and an alert appears. Fix the problem, then press Resume.</p>
    <h3>Header, footer and colours</h3>
    <p>Every email has the same structure: your logo (or organisation name) at the top, the campaign's content in a white card, and a footer with your
    postal address and the Unsubscribe, Manage preferences and View in browser links. Administrators set the logo, brand colours, font and footer line
    in <strong>Email settings → Email design</strong>; headings, buttons and links follow those colours unless you pick a colour for a block.
    A campaign keeps the design it was sent with, even if the design changes later.</p>
    <div class="tip">Start a new or old list with a small batch. A high bounce rate in the first hour is a sign the list needs cleaning before you continue.</div>`)],
  abtest: ['A/B testing subject lines', raw(`
    <h2>Test two subject lines</h2>
    <p>Not sure which subject works better? Let a part of the audience decide before everyone else gets the email.</p>
    <ol>
      <li>In the campaign editor, open <strong>A/B test the subject line</strong> under the subject and switch on <em>Test a second subject line first</em>.</li>
      <li>Write <strong>Subject B</strong>. Personalisation works as in subject A.</li>
      <li>Choose how many people are in the test (10 % to 50 %, split evenly between A and B), how the winner is picked
        (<em>more opens</em> or <em>more clicks</em>) and how long to wait (1 hour to 3 days).</li>
      <li><em>Send test</em> sends you both versions. Then send or schedule as usual.</li>
    </ol>
    <p>When the time is up, the subject with the higher rate goes to everyone else; a tie goes to A. On the campaign page you can follow the result
    and press <em>Choose A now</em> or <em>Choose B now</em> if you don't want to wait. <em>Everyone</em> (100 %) sends A to half and B to the other half,
    without a winner send: useful to learn for the next campaign.</p>
    <div class="tip">Opens are approximate (some mail apps open images by themselves). If your email has a clear button, pick the winner by clicks.
    With small lists a difference is often chance: the test needs at least 10 recipients and is most reliable from about 1 000.</div>`)],
  automations: ['Automations: email series', raw(`
    <h2>Email series that send themselves</h2>
    <p>An <a href="#/automations">automation</a> sends a series of emails to everyone who joins a list: for example a welcome email straight away,
    a tips email two days later and an offer a week after that.</p>
    <ol>
      <li><strong>Create:</strong> Automations → <em>New automation</em>. Give it a name and choose the list. The first email is created for you.</li>
      <li><strong>Write the emails:</strong> open each email to write it, exactly like a campaign. Set the wait for each one: the first email's wait
        counts from when the person joins; later emails count from when the previous email was sent. Add up to 20 emails.</li>
      <li><strong>Start:</strong> press <em>Start automation</em>. Axiom Mail checks every email first (subject, content, unsubscribe link) and marks anything left to do.</li>
    </ol>
    <h3>Who gets it</h3>
    <p>People who join the list <strong>after</strong> you start the automation (or confirm, for double opt-in lists). People already on the list are not
    enrolled; send them a normal campaign instead. Each person gets every email once. Anyone who unsubscribes, bounces or is suppressed gets nothing more.</p>
    <h3>Changing it</h3>
    <p>Press <em>Pause</em> to edit the emails or waits; nothing new is queued while it is paused, and people who joined meanwhile catch up when you
    start it again. The list can't be changed after the first start. An automation can be deleted until it has sent its first email; after that, pause it.</p>
    <h3>Results</h3>
    <p>Each email has its own report (open it from the automation), with the same numbers as a campaign. Automation emails are kept out of the campaign
    list and campaign totals, so they don't distort your campaign results.</p>`)],
  inbox: ['Inbox: replies', raw(`
    <h2>Replies to your campaigns</h2>
    <p>When someone presses Reply on a campaign, it arrives in the <a href="#/inbox">Inbox</a>, linked to the contact and the campaign they answered.
    Out-of-office messages are filed under <em>Auto-replies</em> and never wait for an answer.</p>
    <ol>
      <li><strong>Read:</strong> the person's words come first; the quoted email is folded away. <em>Show original formatting</em> shows the email
        as sent, safely isolated, with remote images blocked until you load them. Attachments are listed for download.</li>
      <li><strong>Answer:</strong> write under the conversation and press <em>Send reply</em>. It goes from your sender address and threads with their
        email in their mail client. If they answer again, it joins the same conversation. Press <em>Attach files</em> to add up to 10 files
        (10 MB each, 20 MB together); programs and scripts can't be attached.</li>
      <li><strong>Organise:</strong> assign a conversation to a colleague, add an <em>internal note</em> (never emailed), and close it when done.</li>
      <li><strong>Unsubscribe requests</strong> ("please remove me") are handled automatically when the request is clear and comes from the contact's
        own address: the contact is unsubscribed, the conversation is closed and a note marked <em>Processed automatically</em> says so.
        Requests Axiom Mail isn't sure about (long emails, a different sender address, "I don't want to unsubscribe") are flagged in red under
        <em>Unsubscribe requests</em>. Press <em>Unsubscribe</em>: the opt-out is recorded on the contact with the conversation as the reason.
        Check this view daily: POPIA requires you to honour these.</li>
    </ol>
    <p>An administrator can set how long closed conversations are kept (Email settings → Replies). After that period they are deleted automatically;
    open conversations are never deleted.</p>
    <div class="tip">Each campaign report has a <em>Replies</em> number, and each contact page lists the person's conversations.
    If the Inbox says replies aren't being collected, an administrator connects the replies mailbox in Email settings → Replies.</div>`)],
  bounces: ['Bounces explained', raw(`
    <h2>How bounces are handled</h2>
    <p>Axiom Mail learns about failed deliveries in three ways:</p>
    <ul>
      <li><strong>While sending:</strong> the receiving server refuses the address immediately (most hard bounces).</li>
      <li><strong>Bounce mailbox:</strong> some servers accept the email and send a failure notice later. Axiom Mail reads these from the
        dedicated bounce mailbox set in Email settings → Bounces, and also picks up spam complaints (feedback reports).</li>
      <li><strong>Provider webhook:</strong> if your email provider can post bounce events, they arrive directly.</li>
    </ul>
    <table class="table table-sm"><thead><tr><th>Server response</th><th>Classification</th><th>What happens</th></tr></thead><tbody>
      <tr><td>550, 5.1.1 user unknown, 5.1.2 bad domain, 5.4.4 no mail server</td><td>Hard bounce</td><td>Suppressed permanently</td></tr>
      <tr><td>4.x.x temporary failure, 4.2.2 / 5.2.2 mailbox full</td><td>Soft bounce</td><td>Retried, then counted; suppressed after the soft-bounce limit (default 3)</td></tr>
      <tr><td>5.7.x policy / spam / authentication rejection</td><td>Review</td><td>Held from sending until a person decides</td></tr>
      <tr><td>Spam complaint (feedback loop)</td><td>Complaint</td><td>Suppressed immediately</td></tr></tbody></table>
    <h3>Why "review"?</h3><p>A 5.7.1 rejection usually means the receiving server did not like the <em>message or your sending setup</em> (for example SPF/DKIM/DMARC),
    not that the mailbox is missing. These addresses are held and listed in the <a href="#/review">Review queue</a>. If many appear at once, check your DNS before releasing them.</p>
    <div class="warn">If the bounce mailbox cannot be read (for example its password changed), a red alert appears on the dashboard. Fix it promptly:
    until then, late bounces are not being recorded.</div>`)],
  suppression: ['Suppression & reactivation', raw(`
    <h2>The suppression list</h2>
    <p>The <a href="#/suppression">suppression list</a> is the permanent record of addresses that must not receive marketing: hard bounces, complaints, unsubscribes and manual blocks.</p>
    <ul><li>It is checked on every import, list change and contact creation.</li>
      <li>It is checked again immediately before each individual email is sent, so a contact who unsubscribes mid-campaign gets nothing more.</li>
      <li>You can suppress addresses that are not contacts yet (e.g. a legal request).</li></ul>
    <h3>Reactivating someone</h3>
    <p>Only <strong>administrators</strong> can lift a suppression, and only with:</p>
    <ol><li>a written reason, and</li><li>a new permission basis: how and when the person gave consent again, with evidence.</li></ol>
    <p>For hard bounces you must also confirm the address now works. Every reactivation is recorded in the audit log.</p>
    <p>Erased contacts (POPIA deletion) are kept only as a one-way code and cannot be reactivated. If they opt in again they are added as a new contact.</p>`)],

  reports: ['Reading the reports', raw(`
    <h2>Reading the reports</h2>
    <h3>Campaign metrics</h3>
    <table class="table table-sm"><tbody>
      <tr><td><strong>Recipients targeted</strong></td><td>Eligible contacts on the campaign's lists when it started.</td></tr>
      <tr><td><strong>Emails sent</strong></td><td>Messages handed to your mail server.</td></tr>
      <tr><td><strong>Delivery failures</strong></td><td>Hard + soft + review bounces. Above 2% deserves attention; above 5% means the list needs cleaning.</td></tr>
      <tr><td><strong>Complaints</strong></td><td>Spam reports. Keep this below 0.1%.</td></tr>
      <tr><td><strong>Unsubscribes</strong></td><td>People who unsubscribed using this campaign's link (exact).</td></tr>
      <tr><td><strong>Opens</strong></td><td><em>Indicative only.</em> Apple Mail Privacy Protection and security scanners inflate opens; image blocking hides them.</td></tr>
      <tr><td><strong>Clicks</strong></td><td>The most reliable engagement signal.</td></tr>
      <tr><td><strong>Delivered</strong></td><td>Emails sent minus delivery failures.</td></tr>
      <tr><td><strong>Click-to-open</strong></td><td>Clicks as a share of opens: how well the content worked once someone opened it.</td></tr></tbody></table>
    <h3>Summary, comparison and charts</h3><p>Each campaign report starts with a plain-language summary and deliverability checks, then compares every rate
    with your previous 10 campaigns (green is better, red is worse). Charts show the path from sent to clicked, opens and clicks over time, and how soon
    people responded. <strong>Results by email provider</strong> shows whether one provider (for example Outlook) is bouncing or filtering your mail.
    <strong>Download PDF report</strong> gives a ready-made A4 report for management or a client, without any recipient addresses.</p>
    <h3>Campaign performance</h3><p>Insights → Campaign performance puts all campaigns from a period side by side, with averages weighted by emails sent
    and a table you can sort by any column. Campaigns sent to fewer than 50 people are left out by default, because a few recipients give misleading rates.</p>
    <h3>Every number opens its details</h3><p>Click any number (on a campaign report, the dashboard, Mail usage or Audience &amp; bounces) to see
    the people or emails behind it: who bounced and why, who clicked a particular link, which emails went out on a given day. Each list links to the
    contact, can be searched, and can be downloaded as CSV by staff and administrators.</p>
    <h3>Audience & bounces</h3><p>Shows where contacts came from, their consent basis, growth, and bounce trends. A source with a high bounce rate is a sign of an old or purchased list.</p>`)],

  popia: ['Exports & POPIA', raw(`
    <h2>Exports and POPIA requests</h2>
    <h3>Everyday exports</h3><p>Under <a href="#/exports">Exports</a> you can download contacts, the suppression list, consent history, status history, bounces and campaign reports as CSV files. Every export is logged.</p>
    <h3>Access request ("what do you hold about me?")</h3><p>Open the contact and click <strong>Data export</strong>. You get a file with their profile, lists, consent records, bounces, engagement and history.</p>
    <h3>Deletion request</h3><p>Administrators open the contact and click <strong>Erase</strong>. The contact and their personal details are deleted from Axiom Mail, keeping only a one-way code on the suppression list so the person is never contacted again.</p>
    <h3>Opt-out by phone or email</h3><p>Open the contact → Actions → <strong>Unsubscribe</strong>, and note how the request arrived.</p>
    <h3>Proving consent</h3><p>Download <em>Consent & unsubscribe history</em>. It shows how and when each permission was obtained or withdrawn, and who recorded it.</p>
    <div class="warn">Axiom Mail supports POPIA compliance but does not make you compliant by itself. Your marketing practices and any reliance on the existing-customer exception (s69(3)) should be reviewed by your information officer.</div>`)],

  deliverability: ['Deliverability setup', raw(`
    <h2>Deliverability: getting into the inbox</h2>
    <p>Your sending domain needs these DNS records. <a href="#/system">System health</a> checks SPF, DMARC and MX for you.</p>
    <table class="table table-sm"><tbody>
      <tr><td><strong>SPF</strong></td><td>Lists the servers allowed to send for your domain. Include your SMTP provider.</td></tr>
      <tr><td><strong>DKIM</strong></td><td>Cryptographically signs each email. Turn it on in your SMTP provider's dashboard for your domain.</td></tr>
      <tr><td><strong>DMARC</strong></td><td>Tells receivers what to do when SPF/DKIM fail. Start with <code>p=none</code> and a reporting address. Required by Gmail and Yahoo for bulk mail.</td></tr>
      <tr><td><strong>Bounce address</strong></td><td>A dedicated mailbox on your domain (Email settings → Bounces) so failures come back to Axiom Mail.</td></tr></tbody></table>
    <ul><li>Send at a steady, moderate rate (Email settings → Sending): 2–5 per second on a new domain, more once your reputation is established.</li>
      <li>Never buy lists. Remove contacts who have not engaged for a long time.</li>
      <li>Keep the bounce rate under 2% and complaints under 0.1%.</li></ul>
    <div class="tip">There is no reliable way to check that a mailbox exists without sending to it. The real delivery result is the source of truth, which is exactly what Axiom Mail tracks.</div>`)],
  roles: ['Users & roles', raw(`
    <h2>Users and roles</h2>
    <table class="table table-sm"><thead><tr><th>Role</th><th>Can</th></tr></thead><tbody>
      <tr><td><strong>Viewer</strong></td><td>See the dashboard, contacts, lists, campaigns, automations, reports and the Inbox. Cannot change anything, answer replies or export personal data.</td></tr>
      <tr><td><strong>Staff</strong></td><td>Everything a viewer can, plus add/edit contacts, manage lists, import, export, write and send campaigns, choose A/B winners,
        build, start and pause automations, answer replies (with attachments), unsubscribe, suppress and resolve reviews.</td></tr>
      <tr><td><strong>Administrator</strong></td><td>Everything, plus Email settings (including Inbox automatic unsubscribe and retention), users, lifting suppressions, erasing contacts, the audit log and the licence.</td></tr>
      <tr><td><strong>Axiom support</strong></td><td>Axiom IT Solution's own account for helping your organisation. Only Axiom support can create or change it.</td></tr></tbody></table>
    <p>Administrators add people, change roles and reset passwords under <a href="/admin/users">Admin → Users</a>. A new person gets a temporary password and must choose
    their own at first sign-in. After too many wrong passwords an email address is locked for a while; a password reset by an administrator lifts the lock.
    Change your own password from the menu under your name.</p>`)],

  admin: ['For administrators', raw(`
    <h2>For administrators</h2>
    <h3>Your service</h3>
    <p>Axiom Mail is a hosted service: your organisation has its own private Axiom Mail and its own database, which Axiom IT Solution runs, updates,
    monitors and backs up. You manage everything in the application from these screens. Emails go out through <strong>your own mail server</strong> (SMTP).</p>
    <ul><li><strong>Managed by Axiom IT Solution</strong>: hosting, the database, daily backups, updates, monitoring, your licence and your web address.</li>
      <li><strong>Managed by you</strong> in <a href="#/settings">Admin → Email settings</a>: organisation and postal address, email design (logo, colours, footer),
      <strong>your mail server</strong> (Email settings → Sending), sender and sending speed, replies and bounce mailboxes (with automatic unsubscribe handling and how long conversations are kept), webhook, Google Analytics tags and
      compliance options. Under <a href="/admin/users">Admin → Users</a>: who has access. <a href="/admin/audit">Admin → Audit log</a> shows who changed what, and <a href="#/system">System health</a> whether everything works.</li></ul>
    <h3>Your mail server</h3>
    <p>Enter your provider's SMTP server, port, username and password under <a href="#/settings/sending">Email settings → Sending</a>. <em>Check connection</em>
    tests the details before you save; <em>Send test email</em> sends a real email once saved. The password is stored encrypted and never shown again.
    Use a provider that allows marketing email (a normal Microsoft 365 or Google Workspace mailbox isn't suitable). If a default server was set up for you,
    it is used until you save your own.</p>
    <h3>Users and recovery</h3>
    <p>Create a personal account for everyone who needs access under <a href="/admin/users">Admin → Users</a>, with the lowest role they need. Keep at least two
    administrators. If every administrator is locked out, contact Axiom IT Solution support, who can restore access.</p>
    <h3>Bounce mailbox</h3>
    <p>Use a mailbox that receives nothing but bounces (for example <code>bounces@yourdomain</code>), set it as the bounce address, and connect it with IMAP.
    Processed messages are moved to a "Axiom-Mail-Processed" folder (or deleted). Never connect a personal inbox.</p>
    <h3>Backups</h3>
    <p><a href="#/system">System health</a> shows the last backup and raises an alert if it failed or is overdue. Set up and restore are described in the administrator guide.
    Test a restore at least once a quarter.</p>`)],
  faq: ['Troubleshooting', raw(`
    <h2>Troubleshooting & FAQ</h2>
    <h3>A contact I imported is not on the list</h3><p>Check the import's row report under <a href="#/imports">Import history</a>. They were probably suppressed, previously unsubscribed from that list, or had no consent basis.</p>
    <h3>Why can't I re-add someone who unsubscribed?</h3><p>By design. They must opt in again, or an administrator must lift the suppression with evidence of new consent.</p>
    <h3>My campaign paused by itself</h3><p>The email server stopped accepting mail (wrong password, server down, sending limit reached). The reason is shown on the campaign page and in System health. Fix it, then press Resume.</p>
    <h3>The test email did not arrive</h3><p>Check spam, then System health → SMTP server. Email settings → Sending → "Send test email" shows the server's exact reply.</p>
    <h3>"The background worker is not running"</h3><p>The app process has stopped or is restarting. Check the hosting logs; emails resume automatically when it is back.</p>
    <h3>Excel shows strange characters</h3><p>Exports are UTF-8 and open correctly in current Excel. In older versions use <em>Data → From Text/CSV</em> and choose UTF-8.</p>
    <h3>Some values in an export start with an apostrophe</h3><p>Values that begin with <code>=</code>, <code>+</code>, <code>-</code> or <code>@</code> are prefixed with <code>'</code> so spreadsheets cannot run them as formulas (a security protection).</p>`)],
};

export async function render(el, ctx, [topic]) {
  const key = G[topic] ? topic : 'start';
  mount(el, html`<div class="page-head"><div><h1>Guides</h1><p>Short, practical help for everyday tasks.</p></div>
      ${ctx.user.role === 'admin' || ctx.user.role === 'support' ? html`<div><a class="btn btn-outline-primary" href="/admin/pitch"><i class="bi bi-easel me-1"></i>About Axiom Mail</a></div>` : ''}</div>
    <div class="row g-3"><div class="col-lg-3"><div class="card"><div class="card-body guide-nav p-2">
      ${Object.entries(G).map(([k, [t]]) => html`<a href="#/guides/${k}" class="${k === key ? 'active' : ''}">${t}</a>`)}</div></div></div>
    <div class="col-lg-9"><div class="card"><div class="card-body guide p-4">${G[key][1]}</div></div></div></div>`);
}
