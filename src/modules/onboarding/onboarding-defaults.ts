export interface OnboardingCoreValue {
  id: string;
  title: string;
  description: string;
  icon: string;
}

export interface OnboardingRuleItem {
  id: string;
  title: string;
  category: string;
  summary: string;
  points: string[];
  icon: string;
}

export interface OnboardingBenefitItem {
  id: string;
  title: string;
  category: string;
  description: string;
  highlights: string[];
  icon: string;
}

export interface OnboardingWalkthroughStep {
  id: string;
  title: string;
  route: string;
  summary: string;
  steps: string[];
  icon: string;
}

export interface OnboardingContentData {
  isEnabled: boolean;
  welcomeHeadline: string;
  welcomeSubheadline: string;
  ceoMessage: string;
  ceoName: string;
  ceoTitle: string;
  companyStory: string;
  mission: string;
  vision: string;
  coreValues: OnboardingCoreValue[];
  rules: OnboardingRuleItem[];
  benefits: OnboardingBenefitItem[];
  walkthroughSteps: OnboardingWalkthroughStep[];
  acknowledgmentText: string;
}

export function buildDefaultOnboardingContent(organizationName: string): OnboardingContentData {
  const trimmedName = organizationName.trim();
  const org = trimmedName || 'our organization';
  const orgSentenceEnd = org.endsWith('.') ? org : `${org}.`;
  const orgPossessive = org.endsWith('s') ? `${org}’` : `${org}’s`;
  const ceoName = trimmedName ? `${trimmedName} Executive Office` : 'Executive Office';

  return {
    isEnabled: true,
    welcomeHeadline: `Welcome to ${org}`,
    welcomeSubheadline:
      'HR orientation and company refresher — meet our leadership and departments, review our official office policies, and understand your statutory and company benefits.',
    ceoMessage:
      `Welcome aboard! We are genuinely glad to have you join ${orgSentenceEnd} Every project we deliver — from client deployments and audio-visual installations to engineering and operations — succeeds because our departments work as one coordinated team. Take time to explore who does what, review our employee benefits and workplace policies carefully, and reach out to HR or your department head whenever you have questions.`,
    ceoName,
    ceoTitle: 'President & Chief Executive Officer',
    companyStory:
      `${org} brings together Audio Visual, Technical Operations, System Development, Sales, Marketing, Finance, and Administration under one roof to deliver dependable end-to-end technology and enterprise solutions.`,
    mission:
      'Deliver dependable, thoughtfully engineered solutions and responsive service that empower our clients and elevate every space we touch.',
    vision:
      'Be the most trusted partner in integrated technology, operations, and enterprise delivery — powered by people who take pride in their craft.',
    coreValues: [
      {
        id: 'value-ownership',
        title: 'Ownership & Accountability',
        description: 'We follow through on every commitment, log our time and work accurately, and solve problems without passing blame.',
        icon: 'pi-verified',
      },
      {
        id: 'value-craft',
        title: 'Craft & Reliability',
        description: 'Whether wiring an AV rack, shipping software, or closing an invoice, quality and safety show up in the details.',
        icon: 'pi-wrench',
      },
      {
        id: 'value-teamwork',
        title: 'One Team Across Departments',
        description: 'Sales, AV, Technical, System Developers, Finance, Marketing, and Admin succeed by communicating early and openly.',
        icon: 'pi-users',
      },
      {
        id: 'value-respect',
        title: 'Respect, Privacy & Integrity',
        description: 'We uphold confidentiality, workplace safety, punctuality, and professionalism with colleagues, clients, and partners.',
        icon: 'pi-heart',
      },
    ],
    rules: [
      {
        id: 'rule-working-hours',
        title: 'Working Hours, Grace Period & Tardiness',
        category: 'Office Manual',
        summary: 'Mon–Thu 8:00 AM–6:00 PM (Office, 12:00–1:00 PM lunch) and Friday WFH (4 hrs); staff must be at their desks working on time.',
        points: [
          'Grace period is 8:01–8:05 AM (no tardiness record); 8:06 AM onwards is marked TARDY. Afternoon coffee break is 20 minutes (3:00–3:20 PM).',
          'Accumulated tardiness/undertime must not exceed 4 times per month; exceeding 2 hours is considered a ½ day absence.',
          'Habitual tardiness (>4 times/month) escalates: 1st Written warning → 2nd warning → 3rd Final warning → 4th 1–5d suspension → 5th 6–15d → 6th 30d → 7th Dismissal.',
        ],
        icon: 'pi-clock',
      },
      {
        id: 'rule-timekeeping',
        title: 'Timekeeping, Overtime & Premium Pay',
        category: 'Attendance & Pay',
        summary: 'Managers and employees share ownership of accurate time logs, prior overtime approval, and payslip verification.',
        points: [
          'Log daily time-in and time-out via the designated attendance system for office and field work; report absences, tardiness, or missed logs without delay.',
          'Obtain prior approval before working overtime (>8 hrs/day, paid at DOLE premium rates); night shift (10:00 PM–6:00 AM) earns at least +10% differential.',
          'Regular/special holiday and rest-day rates follow DOLE rules (5-day workweek = 260 days/yr; daily-paid divisor = 22 days/mo); review payslips and report discrepancies promptly.',
        ],
        icon: 'pi-calendar-clock',
      },
      {
        id: 'rule-loa-regularization',
        title: 'Letter of Appointment (LOA) & Regularization',
        category: 'Employment',
        summary: 'Complete pre-employment documents promptly for LOA release and submit self-evaluations on time before regularization.',
        points: [
          'Employees must submit all required pre-employment documents; the Letter of Appointment (LOA) is processed and released only upon submission and verification.',
          'Submit your Performance Self-Evaluation on or before the prescribed deadline so Coordinators and Management can finalize recommendations before regularization.',
          'Annual salary increases after 1 year are not automatic under Philippine labor law; adjustments follow your contract, company policy & performance evaluation, or statutory wage orders.',
        ],
        icon: 'pi-file-check',
      },
      {
        id: 'rule-confidentiality',
        title: 'Confidentiality (NDA) & Non-Compete',
        category: 'Legal & Privacy',
        summary: `Protect ${org} and client data, proprietary systems, pricing, and relationships under Civil Code, RA 10173, and RA 8293.`,
        points: [
          'Keep client lists, project specs, technical designs, quotations, financials, credentials, and internal reports strictly confidential and for work use only.',
          'Never share internal documents without authorization or use confidential data for personal or third-party gain; return all company assets immediately upon separation.',
          'Comply with signed Non-Compete restrictions safeguarding client relationships and trade secrets during and for the specified period post-employment.',
        ],
        icon: 'pi-lock',
      },
      {
        id: 'rule-safety',
        title: 'Workplace Safety & Client Site Standards',
        category: 'Safety Policy',
        summary: `Workplace safety is everyone’s responsibility — never take shortcuts and follow both ${org} and client-site rules.`,
        points: [
          'Follow established safety rules, wear required Personal Protective Equipment (PPE), practice good ergonomics, and take scheduled breaks.',
          'Prioritize safety over speed; keep workspaces clean and clutter-free to prevent slips, trips, and falls, and participate in safety training.',
          'Report unsafe conditions, hazards, or incidents immediately; know emergency exits and first-aid protocols, and follow client-specific safety rules when on-site.',
        ],
        icon: 'pi-shield',
      },
      {
        id: 'rule-due-process',
        title: 'Termination Rules & DOLE Due Process',
        category: 'Labor Standards',
        summary: 'Under Art. 297 of the Labor Code, disciplinary termination for just cause strictly follows DOLE’s Twin-Notice Rule.',
        points: [
          'Just causes include serious misconduct, willful disobedience, gross/habitual neglect of duties, fraud/breach of trust, crimes against the employer, or analogous policy grounds.',
          'Due process mandates: (1) First Written Notice with at least 5 calendar days to explain, (2) Hearing/Conference to be heard, and (3) Second Written Notice of final decision.',
          'Separation pay is not required for terminations based on just causes unless explicitly provided under specific company policy.',
        ],
        icon: 'pi-briefcase',
      },
    ],
    benefits: [
      {
        id: 'benefit-statutory',
        title: 'Statutory Compensation & 13th Month Pay',
        category: 'Statutory Benefits',
        description: 'Required under Philippine labor and social legislation, administered transparently through Payroll and HR.',
        highlights: [
          '13th Month Pay due to covered rank-and-file employees on or before December 24 (DOLE Labor Advisory No. 21, Series of 2026)',
          'SSS, PhilHealth, and Pag-IBIG statutory contributions and applicable agency loan repayments under each agency’s rules',
          'Regional minimum wage compliance and standard payroll computation (260-day annual workweek factor; 22-day monthly divisor for daily-paid)',
        ],
        icon: 'pi-wallet',
      },
      {
        id: 'benefit-sil',
        title: 'Service Incentive Leave (SIL) & Tenure Credits',
        category: 'Leave Credits',
        description: `Paid leave baseline under DOLE standards paired with annual tenure-based accrual as you grow with ${orgSentenceEnd}`,
        highlights: [
          '5 days paid Service Incentive Leave (SIL) after at least 1 year of service — usable for sick, vacation, or other leave purposes (DOLE Handbook p. 28)',
          '+1 additional leave credit granted for every completed year of service with the Company, subject to company policy',
          'Unused SIL may be converted to cash at year-end if not exhausted, and is convertible upon resignation or separation',
        ],
        icon: 'pi-sun',
      },
      {
        id: 'benefit-meal-profit',
        title: 'Daily Meal Allowance & Year-End Profit Sharing',
        category: 'Company Benefits',
        description: `Everyday office support plus shared recognition of ${orgPossessive} annual company performance.`,
        highlights: [
          'Meal Allowance: ₱60.00 / day when reporting at the office — included in payroll and released 1 week in advance',
          'Onsite client-activity meal allowance is available subject to Management approval',
          'Year-End Profit Sharing distributed annually subject to approved company policy, eligibility criteria, performance targets, and Management approval',
        ],
        icon: 'pi-sparkles',
      },
      {
        id: 'benefit-insurance',
        title: 'Hospitalization Package & Term Life Insurance',
        category: 'Health & Protection',
        description: `Group medical and life protection offered to eligible regular employees under ${orgPossessive} approved plans.`,
        highlights: [
          'Hospitalization Package (Insular Group Package): reimbursement coverage for eligible regular employees subject to plan limits, exclusions, and claim process',
          'Term Life Insurance (Group Life Coverage): protection for eligible regular employees with coverage terms taking effect upon qualification',
          'Contact HR for enrollment documentation, policy schedules, and reimbursement claim guidelines',
        ],
        icon: 'pi-heart-fill',
      },
      {
        id: 'benefit-loans',
        title: 'Employee Personal Loans & Bank Salary Loans',
        category: 'Financial Assistance',
        description: `Emergency financial support options facilitated directly by ${org} or through partner banks.`,
        highlights: [
          `Company Personal Loan / Cash Advance (0% Interest): provided directly by ${org} for emergencies with Management approval, released via payroll and repaid in salary installments without interest`,
          'Bank Salary Loan for Regular Employees (Security Bank & Sterling Bank): facilitated for emergencies with Management approval, salary installment deduction, and standard bank interest rates',
          'Coordinate with HR and Finance for loan application requirements and installment schedules',
        ],
        icon: 'pi-building-columns',
      },
      {
        id: 'benefit-salary-reviews',
        title: 'Salary Reviews & Wage Adjustments',
        category: 'Compensation Policy',
        description: `Clear expectations on how compensation progression works at ${orgSentenceEnd}`,
        highlights: [
          'Philippine labor law does not automatically mandate a salary increase after 1 year of service',
          'Increases apply when stated in your signed employment contract, under company policy / established practice, or via government-mandated wage orders',
          `Salary adjustments at ${org} are subject to applicable laws, company policies, Management approval, and performance evaluation where applicable`,
        ],
        icon: 'pi-chart-line',
      },
    ],
    walkthroughSteps: [
      {
        id: 'walkthrough-attendance',
        title: 'Track Your Daily Attendance',
        route: '/timekeeping/attendance',
        summary: 'Clock in/out for Office (Mon–Thu), Friday WFH, or Field deployments and keep your time logs accurate.',
        steps: [
          'Open Timekeeping → Attendance to log daily time-in (8:00 AM, 5-min grace until 8:05 AM) and time-out.',
          'If assigned to a client site, follow both company and client-site rules and select your active deployment under "Working for".',
          'Missed a punch or need an adjustment? Submit a fix under Timekeeping → Corrections without delay.',
        ],
        icon: 'pi-clock',
      },
      {
        id: 'walkthrough-timesheet',
        title: 'Log Weekly Timesheets',
        route: '/timekeeping/timesheet',
        summary: 'Record hours spent on client projects, tickets, or internal operations before weekly cutoff.',
        steps: [
          'Navigate to Timekeeping → Timesheet to log daily work entries against projects or tickets.',
          'Obtain prior Management approval before working overtime and ensure entries match your approved schedule.',
          'Review approved or returned entries and verify payslips regularly, raising discrepancies promptly.',
        ],
        icon: 'pi-calendar',
      },
      {
        id: 'walkthrough-tickets',
        title: 'Collaborate on Tickets & Company Guide',
        route: '/tickets',
        summary: 'Track tasks, service requests, and revisit HR policies and benefits anytime.',
        steps: [
          'Check "My tickets" at the top of the sidebar for work assigned to you across departments.',
          'Keep client data, project specs, and credentials confidential when posting updates or sharing files.',
          'Visit Workspace → Company Guide anytime to review the org chart, office policies, and benefits refresher.',
        ],
        icon: 'pi-inbox',
      },
    ],
    acknowledgmentText: `I have read and understood ${orgPossessive} organization structure, office policies, attendance and safety rules, confidentiality obligations, and employee benefits.`,
  };
}
