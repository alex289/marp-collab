# Slide overview

Open **Slides** in the workspace sidebar. Click a thumbnail or press Enter on its number to jump to the slide in the editor. Slides with a `<!-- presenter: Name -->` comment show a presenter avatar or initials badge beneath their slide number (and next to their headings in **Outline**); hover a badge to see the presenter's full name. Drag a thumbnail to reorder it. Right-click a thumbnail or press Shift+F10 on its number to open its actions. The panel header has **Add slide**, which adds a slide after the active one, and **Select slides**.

Choose **Select slides** to select several thumbnails. Shift-click selects a range, and clicking a section name selects its slides. While you select, the panel header shows the count with buttons to move the selection up or down or delete it. Drag a selected thumbnail to move the selection together, or right-click a selected thumbnail for the same actions. Undo in the editor reverses the whole action.

Use **Start section here** in a thumbnail's actions to name a group that runs from that slide to the next section. Click a section name to jump to its first slide. In the actions of a slide in a section, you can rename the section, move it past an adjacent named section, or remove its label while keeping its slides. Section names are stored at the top of their first slide as `<!-- section: Name -->` comments. Like `presenter:` and `demo:`, MarpCollab keeps them out of the presenter notes. Other Marp tools show them as speaker notes.

Read-only viewers can still use thumbnail navigation. Decks with Markdown includes or implicit heading-based slide breaks use source editing for slide changes.

Put deck-wide directives in the YAML front matter to keep them independent of slide edits. The overview stops edits that would change a deck-wide setting, or change how slides that stay in place look through directives they inherit, such as `paginate` or `class` without an underscore.

A moved slide joins the section of the slide it passes. Moving the last slide of a section down takes it past the first slide of the next section.

## Split a deck between presenters

Choose **Split between presenters** in the panel header to assign every slide to someone. Select who presents, put them in speaking order, and add people without an account by name. Each presenter gets one run of consecutive slides, stored as `<!-- presenter: Name -->` comments on the slides. This replaces the presenters already set in the deck. Undo in the editor reverses the split.

The dialog shows each presenter's slides, estimated speaking time and percentage of the talk. Everyone speaks for about the same time by default. Change a presenter's **Share** to give them more or less: someone at 50% speaks half as long as someone at 100%.

The speaking time of a slide is an estimate:

- Slides take 30 seconds plus up to 90 seconds for their text. Speaker notes raise the estimate if reading them aloud at 130 words per minute takes longer.
- The first slide, slides with only headings, and slides with a `_class` that contains `title`, such as `title-page`, take 15 seconds unless their notes are longer. A presenter change right after a title slide is avoided where possible.
- Demos add 3 minutes. A slide is a demo if it has a [`demo` comment](live-demos.md) or its first heading starts with “Demo” or “Live demo”.
