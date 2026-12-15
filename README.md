# Zendesk Macro Library

A browser-based tool for reviewing Zendesk macro exports. Load one or more JSON export files to search and filter macros by title, description, message, status, or category. The tool converts HTML message content into readable text, lets you copy individual messages, and downloads all loaded macros as a formatted `.txt` file. Each macro’s **Other actions** section starts expanded.

The text download includes every loaded macro, regardless of the current search or filters. It includes each macro’s title, status, category, description, message text, and other actions. Paragraph and line breaks are retained.

Selected JSON files are processed in the browser. They are not uploaded to the site or saved in browser storage. Reloading or closing the page clears the loaded files.
