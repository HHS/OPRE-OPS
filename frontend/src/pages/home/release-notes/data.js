/*
NOTE: This file contains the release notes data for the OPS application.
NOTE: Each release is an object with a version, date, and an array of changes.
NOTE: Each change has an id, subject, type, and description.
NOTE: types of changes are 'New Feature', 'Improvements', 'Fixes'
*/
export const data = [
    {
        releaseDate: "2026-12-16",
        version: "1.529.0",
        changes: [
            {
                id: "0001",
                subject: "Division & Staffing filter",
                type: "New Feature",
                description:
                    "You can now filter the Agreements and Budget Lines lists by division or by COR with the new Division & Staffing filter. Pick a whole division, specific people, or both, so it's easier to find the information you're looking for."
            },
            {
                id: "0002",
                subject: "Award & Modification History",
                type: "New Feature",
                description:
                    "We added Award & Modifications History to the Award & Modifications tab which will provide you with details on the initial award and any modifications for selected contracts and AAs."
            },
            {
                id: "0003",
                subject: "Filters stay applied",
                type: "Improvements",
                description:
                    "Your selected filters and fiscal year on all list pages now stay applied as you move around OPS."
            },
            {
                id: "0004",
                subject: "Agreement nicknames",
                type: "Improvements",
                description:
                    "Tables, dropdowns, filters and notifications now show an agreement's nickname instead of its full title. You'll still see the full title on the agreement's details page."
            },
            {
                id: "0005",
                subject: "Smoother tab switching",
                type: "Improvements",
                description:
                    "Switching tabs keeps your scroll position, no longer bringing you back to the top of the page."
            },
            {
                id: "0006",
                subject: "Exporting OBE (Overcome by Events) budget lines",
                type: "Fixes",
                description:
                    "We fixed a bug where exporting an agreement's budget lines left out OBE budget lines. They're now included to better match what you see in OPS."
            },
            {
                id: "0007",
                subject: "Grant numbers on budget lines",
                type: "Fixes",
                description:
                    "We fixed a bug where a budget line could lose its grant number after you saved changes to the agreement."
            }
        ]
    },
    {
        releaseDate: "2026-11-05",
        version: "1.506.3",
        changes: [
            {
                id: "0001",
                subject: "Search agreements",
                type: "New Feature",
                description:
                    "You can now search for any agreement right from the search box at the top of every page. Just start typing an agreement's title, nickname, ODN, contract number, grant number, purchase order number or task order number, and pick it from the list as you type."
            },
            {
                id: "0002",
                subject: "Agreement Period of Performance",
                type: "Improvements",
                description:
                    "Agreements now show their overall Period of Performance — the full date range they cover — right on the Agreement Details page, so you can see at a glance when an agreement starts and ends."
            },
            {
                id: "0003",
                subject: "Redesigned OPS Home Page",
                type: "Improvements",
                description:
                    'We redesigned the OPS home page to focus on what\'s new and what\'s coming next. You\'ll see a personalized welcome message, a "What\'s New" tab with the latest updates, an "OPS Benefits" tab, and an "OPS at a Glance" tab showing what we\'re currently working on.'
            },
            {
                id: "0004",
                subject: "Edit executing budget lines",
                type: "Improvements",
                description:
                    "You can now edit budget lines that are already executing without waiting for Division Director approval, just like planned budget lines — up until you request pre-award approval."
            },
            {
                id: "0005",
                subject: "Enter past dates on budget lines",
                type: "Improvements",
                description:
                    "Based on your feedback, you can now save a budget line with an Obligate By date in the past, whether you're creating it or editing it."
            },
            {
                id: "0006",
                subject: "More grant funding period options",
                type: "Improvements",
                description:
                    "Based on your feedback, you can now choose 36-month and 60-month funding periods when setting up a grant, in addition to the existing options."
            },
            {
                id: "0007",
                subject: "Helpful tooltips on list page headings",
                type: "Improvements",
                description:
                    "The Agreements and Projects list pages now have a small info icon next to the title. Hover over it, or focus it with your keyboard, to see a quick explanation of what the page shows."
            },
            {
                id: "0008",
                subject: "Create Project success message",
                type: "Fixes",
                description:
                    "We fixed a bug where the success message after creating a project didn't name the project you just created. It now does, matching the message you see when creating an agreement."
            },
            {
                id: "0009",
                subject: "Cancelling a status change",
                type: "Fixes",
                description:
                    "We fixed a bug where cancelling a budget line status change sent you back to the agreements list. It now returns you to the agreement's Budget Lines tab instead."
            },
            {
                id: "0010",
                subject: "CAN funding edit access",
                type: "Fixes",
                description:
                    "We fixed a bug where the edit button for CAN funding was showing for users who shouldn't have access. It's now only visible to Budget Team members."
            }
        ]
    },
    {
        releaseDate: "2026-10-16",
        version: "1.485.5",
        changes: [
            {
                id: "0001",
                subject: "Procurement shop changes",
                type: "Fixes",
                description:
                    "We fixed a bug where you could pick a new procurement shop on an agreement even when the change couldn't be saved, like when budget lines are already in execution or obligated. The dropdown is now turned off in those cases and explains why, instead of showing a generic error after you save."
            },
            {
                id: "0002",
                subject: "Fiscal year dropdown",
                type: "Fixes",
                description:
                    'We fixed a bug where the "All" option jumped to the bottom of the fiscal year dropdown after you picked a specific year. "All" now always stays at the top, wherever you use the fiscal year filter.'
            }
        ]
    },
    {
        releaseDate: "2026-09-11",
        version: "1.464.3",
        changes: [
            {
                id: "0001",
                subject: "View a Grant",
                type: "New Feature",
                description:
                    "You can now view a grant's details in OPS, including attributes unique to grants and a summary of budget lines organized by grant number."
            },
            {
                id: "0002",
                subject: "Edit a Grant",
                type: "New Feature",
                description:
                    "You can now edit an existing grant's details, grant numbers, and budget lines whenever information changes."
            },
            {
                id: "0003",
                subject: "Procurement Tracker Step 6 — Award",
                type: "New Feature",
                description:
                    "The procurement tracker now includes step 6 for award. During this step, CORs will upload the signed award and enter award information. Next the budget team will review everything before officially awarding the agreement."
            },
            {
                id: "0004",
                subject: "Grant ALN Numbers",
                type: "Improvements",
                description:
                    "The ALN numbers dropdown for grants now displays the real ALN numbers from OPRE instead of placeholder values."
            }
        ]
    },
    {
        releaseDate: "2026-08-26",
        version: "1.456.0",
        changes: [
            {
                id: "0001",
                subject: "Create a grant",
                type: "New Feature",
                description:
                    "You can now create grants in OPS! This includes adding grant-specific details such as the NOFO number, budget periods, ALN numbers and grant numbers."
            },
            {
                id: "0002",
                subject: "Displaying Division Director and Deputy Director on portfolios",
                type: "New Feature",
                description:
                    "The portfolio summary section now displays the Division Director and Deputy Director next to the Team Leader, so you can easily see who manages each portfolio."
            },
            {
                id: "0003",
                subject: "Agreement PoP validation",
                type: "New Feature",
                description:
                    "We added validation to improve data accuracy by ensuring a budget line's Obligate By date falls within the agreement's period of performance."
            },
            {
                id: "0004",
                subject: "Alphabetical sorting on agreement",
                type: "Fixes",
                description:
                    "We fixed a bug related to the default sort order in the agreements list. It now sorts the agreement name alphabetically by default."
            },
            {
                id: "0005",
                subject: "Project dropdown now shows all projects",
                type: "Fixes",
                description:
                    "We fixed a bug related to the project dropdown not displaying all available projects in OPS."
            },
            {
                id: "0006",
                subject: "Reducing approvals across OPS",
                type: "Improvements",
                description:
                    "Moving budget lines from Draft to Planned (and edits within Planned status) no longer requires an approval from a division director, streamlining routine budget work."
            },
            {
                id: "0007",
                subject: "Editing procurement tracker notes",
                type: "Improvements",
                description:
                    "You can now save notes in the procurement tracker steps 1\u20136 at any time, including before or after steps are completed. This allows you to provide updates on procurement status as you go."
            }
        ]
    },
    {
        releaseDate: "2026-07-31",
        version: "1.440.1",
        changes: [
            {
                id: "0001",
                subject: "Procurement tracker step 5",
                type: "New Feature",
                description:
                    "The procurement tracker is available through step 5 for pre-award. During this step, CORs or other team members request pre-award approval on their agreements to confirm everything looks good before uploading the final consensus memo to the HHS Consolidated Acquisition Solution (HCAS). We are just wrapping up one last part of step 5 for the budget team to submit the requisition."
            },
            {
                id: "0002",
                subject: "Unique agreement name validation",
                type: "New Feature",
                description:
                    "We added validation to improve data accuracy by preventing duplicate agreement titles or nicknames."
            },
            {
                id: "0003",
                subject: "Displaying a CAN's nickname",
                type: "New Feature",
                description:
                    "The CAN dropdown now displays the CAN nickname alongside the number for easier identification."
            }
        ]
    },
    {
        releaseDate: "2026-06-17",
        version: "1.413.3",
        changes: [
            {
                id: "0001",
                subject: "View Project Spending tab",
                type: "New Feature",
                description:
                    "You can now view a breakdown of a project's total spending for a selected FY and a list of all agreements within it on the Project Spending tab."
            },
            {
                id: "0002",
                subject: "View Project Funding tab",
                type: "New Feature",
                description:
                    "You can now view a breakdown of a project's funding for a selected FY and a list of all CANs associated with it on the Project Funding tab."
            },
            {
                id: "0003",
                subject: "Filter CAN list by all fiscal years",
                type: "Improvements",
                description: "You can now filter the CANs list page by all fiscal years."
            },
            {
                id: "0004",
                subject: "CAN Funding",
                type: "Improvements",
                description:
                    "Each CAN now includes the TAS number in the CAN funding information. Also, when editing a CAN's budget and funding, there's improved detection of unsaved changes to prevent losing edits, and clear information on why CAN funding cannot be edited for previous fiscal years."
            },
            {
                id: "0005",
                subject: "Improved agreement validations",
                type: "Improvements",
                description:
                    "Agreements now have improved validation for required fields on status change requests, as well as validation that agreement titles and nicknames are unique."
            },
            {
                id: "0006",
                subject: "For Review tab visibility",
                type: "Fixes",
                description:
                    "There was a bug where the For Review tab on the agreement list page was displaying for all users, even when they don't have the permissions to review and approve. Now only reviewer/approver roles can view change requests in the For Review tab in agreements."
            },
            {
                id: "0007",
                subject: "Missing change requests for Reviewer/Approvers",
                type: "Fixes",
                description:
                    "A user reported a bug in which they were not able to see any change requests on their For Review tab. After investigating we discovered it had to do with missing pagination which has been resolved. Now, all change requests can be viewed."
            },
            {
                id: "0008",
                subject: "Saving agreement drafts",
                type: "Fixes",
                description:
                    "We discovered a bug that when you save an agreement as a draft, it was not being saved. That problem has now been fixed."
            },
            {
                id: "0009",
                subject: "Adding cents to budget line amounts",
                type: "Fixes",
                description:
                    "We discovered a bug where cents were not being properly accounted for in budget line amounts and that has now been fixed."
            },
            {
                id: "0010",
                subject: "Missing procurement tracker for executing budget lines",
                type: "Fixes",
                description:
                    "Some budget lines in executing status did not have an active procurement tracker as expected because they were migrated instead of manually entered inside OPS. We've since deployed a fix so that all budget lines in executing status will have a procurement tracker, regardless if they were migrated or entered into OPS manually."
            }
        ]
    },
    {
        releaseDate: "2026-04-10",
        version: "1.355.8",
        changes: [
            {
                id: "0001",
                subject: "View a list of projects",
                type: "Improvements",
                description:
                    "You can now view a list of all projects in OPS including a breakdown of research projects vs admin & support projects. The table includes project names, types, start dates, end dates, FY totals and lifetime totals, as well as additional information on what agreements are included. You can utilize filters to search or narrow down your results, and export to download the data to an excel file."
            },
            {
                id: "0002",
                subject: "View a project",
                type: "Improvements",
                description:
                    "Each project now has its own page where you can dig into the details about that specific project. The project details tab displays a description of the project, nickname, project type, start date, end date, portfolios, research methodologies, special topics/populations and team members, as well as a history of changes. Project spending and funding information will be added soon!"
            },
            {
                id: "0003",
                subject: "Improved Loading Experience",
                type: "Improvements",
                description:
                    "We improved the loading experience by updating how tables render data. Instead of displaying partial updates or “loading…” placeholders in individual cells, data now appears in a single, fully populated view rather than updating incrementally."
            }
        ]
    },
    {
        releaseDate: "2026-03-13",
        version: "1.326.0",
        changes: [
            {
                id: "0001",
                subject: "Procurement Tracker Steps 1-4",
                type: "New Feature",
                description:
                    "If an agreement has budget lines in executing status, you can now track your progress through procurement up to step 4. Steps 1-4 include acquisition planning, pre-solicitation, solicitation, and evaluation. Step 5 (pre-award) and step 6 (award) will be developed soon!"
            },
            {
                id: "0002",
                subject: "Changing the Project For an Agreement",
                type: "Improvements",
                description:
                    "You can now change the project associated to each agreement by clicking edit on the agreement details page (only DDs, Team Leaders, CORs, ACORs, and other team members listed on each agreement can edit them)."
            },
            {
                id: "0003",
                subject: "New Agreements List",
                type: "Improvements",
                description:
                    "Based on your feedback, the agreements list page now includes new columns such as Start, End, Total and FY25 Obligated, as well as new graphs showing the total # of agreements per FY and the breakdown of agreement types. This builds on the new filters updated in the last release providing you with even more diverse ways to view your agreement data."
            },
            {
                id: "0004",
                subject: "Performance Improvements",
                type: "Improvements",
                description:
                    "We’ve made some recent performance improvements that will reduce the time it takes to sign-in or load data across tables."
            }
        ]
    },
    {
        releaseDate: "2026-02-13",
        version: "1.289.3",
        changes: [
            {
                id: "0001",
                subject: "Exporting Budget Lines From an Agreement",
                type: "New Feature",
                description:
                    "Now you can export the budget lines of a single agreement to a spreadsheet so you can manipulate the data and take external action on those budget lines."
            },
            {
                id: "0002",
                subject: "Sub-Services Components",
                type: "Improvements",
                description:
                    "A new tooltip will display on the edit and delete actions for sub-services components, reminding you that this is legacy data from MAPS that cannot be changed in the OPS user interface. If you need to edit or delete these services components, please submit a Budget Support Request through ORBIT. For more information, please check out the FAQ on “Is there a way to create sub services components, such as SC2-A, SC2-B, SC2-C?”"
            },
            {
                id: "0003",
                subject: "Compare Fiscal Years Filter",
                type: "Improvements",
                description:
                    "Based on your feedback, we made some improvements to the fiscal year filtering on the Agreements List and Budget Lines List. The Fiscal Year dropdown defaults to the current FY and lets you quickly move between individual FYs one at a time. For deeper analysis, the Filters tool allows you to compare multiple fiscal years or combine all fiscal years into one view."
            },
            {
                id: "0004",
                subject: "Portfolios List",
                type: "Improvements",
                description:
                    "Based on your feedback, the Portfolios List now includes a graph that shows a breakdown of the OPRE budget across portfolios. The table below includes a snapshot of each portfolio's FY budget, spending and available/remaining budget. Filters enable you to adjust your view by portfolio, FY budget or % budget available."
            },
            {
                id: "0005",
                subject: "Awarded Agreements",
                type: "Improvements",
                description:
                    "Awarded agreements will now display with an “Awarded” tag above the agreement title so you can quickly distinguish between new and awarded agreements."
            }
        ]
    },
    {
        releaseDate: "2025-12-5",
        version: "1.235.0",
        changes: [
            {
                id: "0001",
                subject: "Updated ORBIT Process",
                type: "Fixes",
                description:
                    "OPS-support will now be directed to ORBIT instead of emailing opre-ops-support@flexion.us This has been updated throughout OPS and in the OPS User Guide."
            },
            {
                id: "0002",
                subject: "Filter by Agreement Name",
                type: "Improvements",
                description:
                    "You can now search for a specific agreement by typing the agreement name in the agreement filter on the agreements list page. For more detailed information, check out the How-To Guide for “How to find a specific agreement”."
            },
            {
                id: "0003",
                subject: "Unsaved Changes Tag",
                type: "Improvements",
                description:
                    "We added an “unsaved changes” tag that will display when you are editing an agreement as a reminder to save & exit when you are done making changes."
            },
            {
                id: "0004",
                subject: "Save Changes Reminder Modal",
                type: "Improvements",
                description:
                    "You will now see a pop-up modal if you navigate away from edit mode without saving your changes. From here you can either save or cancel your changes before proceeding."
            },
            {
                id: "0005",
                subject: "Edit an Assisted Acquisition",
                type: "New Feature",
                description:
                    "Contracts are no longer the only agreement type available in OPS. You can now also edit details (including services components and budget lines) for assisted acquisitions."
            }
        ]
    },
    {
        releaseDate: "2025-11-14",
        version: "1.222.1",
        changes: [
            {
                id: "0001",
                subject: "Pagination on Agreements List",
                type: "Improvements",
                description:
                    "In order to improve loading time and UI consistency, we’ve added pagination to the Agreements List. Each page contains 25 rows and you can navigate between pages to find what a specific agreement."
            },
            {
                id: "0002",
                subject: "Export an Agreement",
                type: "New Feature",
                description:
                    "There is now an export button on every agreement where you can export the agreement’s services components and budget lines."
            }
        ]
    },
    {
        releaseDate: "2025-09-25",
        version: "1.194.5",
        changes: [
            {
                id: "0001",
                subject: "Agreement History Improvements",
                type: "Improvements",
                description: "The agreement history has now been enhanced to include more detailed agreement changes."
            },
            {
                id: "0002",
                subject: "View an Assisted Acquisition",
                type: "New Feature",
                description:
                    "Contracts are no longer the only agreement type available in OPS. You can now also view all details for assisted acquisitions (AAs). This includes the unique attributes to AAs such as who the agreement is between (requesting and servicing agency) or other AA-specific details. This work will also remove the alert from the top of AA agreement pages showing which agreement types are still being developed."
            },
            {
                id: "0003",
                subject: "Error Messaging for Sign-in Issues",
                type: "Improvements",
                description:
                    "Previously when encountering a sign-in issue, users were re-directed to provide their credentials again leading to confusion. We’ve now improved this scenario by displaying a clear alert banner that will explain when there is a login issue and who to contact or when your account has been de-activated and what to do next."
            }
        ]
    },
    {
        releaseDate: "2025-07-23",
        version: "1.147.1",
        changes: [
            {
                id: "0001",
                subject: "Overcome by Events (OBE) Budget Lines",
                type: "New Feature",
                description:
                    "Any budget lines that have been defined as “overcome by events” or no longer happening have been labeled as such. These budget lines remain included in the agreement total, but are not subtracted from any CANs or your budget."
            },
            {
                id: "0002",
                subject: "Editing Procurement Shops with Approvals",
                type: "New Feature",
                description:
                    "Now when you edit a procurement shop on an agreement, it will trigger an approval from your Division Director so they can maintain oversight on budget changes and any changes to budget line fees that might impact the agreement total."
            },
            {
                id: "0003",
                subject: "Agreements Updated with Correct Procurement Shops",
                type: "New Feature",
                description:
                    "All agreements in OPS have been recently updated with their correct procurement shop. However, the fee rate of each procurement shop is not currently displayed, but will be soon. This means your agreement totals might still be a little off until the total fees are applied.."
            },
            {
                id: "0004",
                subject: "Number Formatting on Exports",
                type: "Improvements",
                description:
                    "When you export a spreadsheet from OPS, columns for currency ($) will now appear as plain text which enables pivot tables and calculations on the data."
            }
        ]
    },
    {
        releaseDate: "2025-07-02",
        version: "1.135.0",
        changes: [
            {
                id: "0001",
                subject: "OPS Release Notes & What's Next",
                type: "New Feature",
                description:
                    "You can now view details about what's new and what's next directly in OPS instead of referencing the google document."
            },
            {
                id: "0002",
                subject: "Sorting on Table Columns",
                type: "Improvements",
                description:
                    "You can now click on any column in a table to change how the table is sorted from top to bottom."
            },
            {
                id: "0003",
                subject: "Alphabetical Sorting on Team Members Selection/Dropdown Menu",
                type: "Improvements",
                description:
                    "When you add a Project Officer or team member to an agreement, the list of OPRE staff is now sorted alphabetically by first name so it’s easier to find a specific individual."
            },
            {
                id: "0004",
                subject: "Division Directors & Team Leaders Included as Editors on Their Agreements",
                type: "Improvements",
                description:
                    "Division Directors and Team Leaders will be automatically added as team members to any agreements using their Portfolios/Division’s CANs. This will also enable them to edit those agreements."
            },
            {
                id: "0005",
                subject: "OCDO Portfolios",
                type: "Improvements",
                description: "The OCDO-related portfolios were recently added into OPS."
            }
        ]
    }
];
