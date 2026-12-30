"use client";
import React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { EmployeeShellProvider, markEmployeePortal } from "@/lib/access-control/employee-shell";
import {
  employeeDisplayNameFromRecord,
  sanitizeEmployeeDisplayName,
} from "@/lib/employee-login-lookup";
import { EmployeeSessionProvider } from "./employee-session-context";
import {
  FaTachometerAlt,
  FaUser,
  FaUsers,
  FaSearch,
  FaTicketAlt,
  FaInbox,
  FaClipboardList,
  FaCalendarAlt,
  FaWallet,
  FaChartLine,
  FaChartBar,
  FaCreditCard,
  FaHandshake,
  FaNotesMedical,
  FaLandmark,
  FaCog,
  FaCoffee,
  FaFileAlt,
  FaEdit,
  FaKey,
  FaBoxes,
  FaUserPlus,
  FaListAlt,
  FaCalendarCheck,
  FaIdCard,
} from "react-icons/fa";
import { FiChevronDown, FiChevronRight } from "react-icons/fi";
import styles from "../layout-dashboard.module.css";
import empStyles from "./emp-shell.module.css";
import { fetchShellBranding } from "../shell-branding-api";
import { EmployeeAvatar } from "../components/EmployeeAvatar";
import { EmployeeProfileMenu } from "./components/EmployeeProfileMenu";
import { NotificationBell } from "./components/NotificationBell";
import { InboxToastHost } from "./components/InboxToastHost";
import { MedicalPackageBadge } from "./components/MedicalPackageBadge";
import { InteractGlobeLogo } from "./components/InteractGlobeLogo";
import { syncInteractGuardBind } from "./sync-interact-guard";
import {
  normalizeMedicalPackage,
  type MedicalPackageId,
} from "@/lib/medical-package";
import { fetchAccessControlMe } from "@/lib/access-control/me-client-cache";

/** Guard face challenge host — keep off the first-paint JS graph. */
const GuardPresenceFaceHost = dynamic(
  () =>
    import("./GuardPresenceFaceHost").then((m) => m.GuardPresenceFaceHost),
  { ssr: false, loading: () => null },
);

/** Mount face host only after idle so home clock buttons stay snappy on refresh. */
function DeferredGuardPresence({
  employeeId,
  employeeName,
}: {
  employeeId: string;
  employeeName: string;
}) {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    let idleId: number | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const go = () => setReady(true);
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      idleId = window.requestIdleCallback(go, { timeout: 5000 });
    } else {
      timeoutId = setTimeout(go, 2000);
    }
    return () => {
      if (idleId !== undefined && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);
  if (!ready) return null;
  return (
    <GuardPresenceFaceHost employeeId={employeeId} employeeName={employeeName} />
  );
}

function greetingLabel() {
  return "Welcome Back";
}

/** Isolated so typing does not re-render ClockBreakPrayer / dashboard children. */
function HeroSearch() {
  const [searchQuery, setSearchQuery] = React.useState("");
  return (
    <label className={empStyles.heroSearch}>
      <FaSearch className={empStyles.heroSearchIcon} aria-hidden />
      <input
        type="search"
        className={empStyles.heroSearchInput}
        placeholder="Search"
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        aria-label="Search"
      />
    </label>
  );
}

type NavTab = { name: string; path: string; icon: React.ReactNode };
type MenuItem = { name?: string; path?: string };

function pathBase(p: string) {
  return String(p || "").split("?")[0];
}

/** Match sidebar tab — summaries use distinct paths (/summaries/break). */
function navTabIsActive(
  pathname: string | null | undefined,
  searchParams: URLSearchParams | null,
  tabPath: string,
): boolean {
  const path = String(pathname || "");
  const rawTab = String(tabPath || "");
  const [tabBaseRaw, tabQuery = ""] = rawTab.split("?");
  const tabBase = tabBaseRaw || "";
  if (!tabBase) return false;

  if (tabBase === "/employee-dashboard") {
    return path === "/employee-dashboard";
  }

  // Exact path match (Break / Prayer / Attendance each have their own path).
  if (path === tabBase) return true;

  // Single Summaries hub tab stays active on all summary views (admin-style).
  if (
    tabBase === "/employee-dashboard/summaries" ||
    tabBase === "/summaries"
  ) {
    if (
      path === tabBase ||
      path.startsWith(`${tabBase}/`) ||
      path === "/employee-dashboard/summaries" ||
      path.startsWith("/employee-dashboard/summaries/") ||
      path === "/summaries" ||
      path.startsWith("/summaries/")
    ) {
      return true;
    }
    return false;
  }

  // Child routes under a more specific tab path.
  if (path.startsWith(`${tabBase}/`)) return true;

  // Legacy menu cache still using ?view=break while URL is /summaries/break.
  if (tabQuery) {
    const want = new URLSearchParams(tabQuery).get("view");
    if (want && (path === `/employee-dashboard/summaries/${want}` || path === `/summaries/${want}`)) {
      return true;
    }
    if (
      want &&
      (path === "/employee-dashboard/summaries" || path === "/summaries")
    ) {
      const have = searchParams?.get("view") || "attendance";
      return have === want;
    }
  }

  return false;
}

/** Bump when menu paths change so stale localStorage links (e.g. ?view=) refresh. */
const ACCESS_MENU_CACHE_KEY = "employeeAccessMenuCache_v19";

const LOAN_ADVANCE_TAB: NavTab = {
  name: "Loan & Advance",
  path: "/employee-dashboard/loan-advance",
  icon: <FaHandshake />,
};

const BASE_EMPLOYEE_TABS: NavTab[] = [
  { name: "Employee Dashboard", path: "/employee-dashboard", icon: <FaTachometerAlt /> },
  { name: "My Info", path: "/employee-dashboard/my-info", icon: <FaUser /> },
  { name: "My Documents", path: "/employee-dashboard/my-documents", icon: <FaIdCard /> },
  { name: "Inbox", path: "/employee-dashboard/inbox", icon: <FaInbox /> },
  { name: "My Team", path: "/employee-dashboard/my-team", icon: <FaUsers /> },
  LOAN_ADVANCE_TAB,
  { name: "Leave Ledger", path: "/employee-dashboard/leave-ledger", icon: <FaFileAlt /> },
  { name: "My Ticket Inbox", path: "/employee-dashboard/my-tickets", icon: <FaInbox /> },
];

function buildAccessTabsFromPayload(
  menu: MenuItem[],
  permissions: string[],
): NavTab[] {
  const basePaths = new Set(BASE_EMPLOYEE_TABS.map((t) => t.path));
  const tabs: NavTab[] = [];
  if (permissions.includes("ops.tickets.view")) {
    tabs.push({
      name: "Ticket Inbox",
      path: "/employee-dashboard/tickets",
      icon: iconForPath("/employee-dashboard/tickets", "Ticket Inbox"),
    });
  }
  for (const item of menu) {
    const path = String(item.path || "");
    const name = String(item.name || "");
    if (!path || !name || basePaths.has(path)) continue;
    if (tabs.some((t) => t.path === path)) continue;
    tabs.push({ name, path, icon: iconForPath(path, name) });
  }
  return tabs;
}

function readCachedAccessTabs(employeeId: string): NavTab[] {
  if (typeof window === "undefined" || !employeeId) return [];
  try {
    const raw = localStorage.getItem(ACCESS_MENU_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as {
      employeeId?: string;
      menu?: MenuItem[];
      permissions?: string[];
    };
    if (String(parsed.employeeId || "") !== String(employeeId)) return [];
    return buildAccessTabsFromPayload(
      Array.isArray(parsed.menu) ? parsed.menu : [],
      Array.isArray(parsed.permissions) ? parsed.permissions : [],
    );
  } catch {
    return [];
  }
}

function writeAccessMenuCache(
  employeeId: string,
  menu: MenuItem[],
  permissions: string[],
  roleSlug: string,
) {
  try {
    localStorage.setItem(
      ACCESS_MENU_CACHE_KEY,
      JSON.stringify({ employeeId, menu, permissions, roleSlug }),
    );
    localStorage.setItem("accessPermissions", JSON.stringify(permissions));
    localStorage.setItem("accessRoleSlug", roleSlug);
  } catch {
    /* ignore */
  }
}

function iconForPath(path: string, name: string): React.ReactNode {
  if (path.includes("my-team") || name.includes("Team")) return <FaUsers />;
  if (path.includes("leave") || name.includes("Leave") || path.includes("calendar")) {
    return <FaCalendarAlt />;
  }
  if (path.includes("meeting")) return <FaUsers />;
  if (path.includes("break") || path.includes("prayer")) return <FaCoffee />;
  if (path.includes("leave-ledger") || name.includes("Leave Ledger")) return <FaFileAlt />;
  if (path.includes("ticket") || name.includes("Ticket")) return <FaTicketAlt />;
  if (path.includes("commission")) return <FaChartLine />;
  if (path.includes("reports")) return <FaChartBar />;
  if (path.includes("loan")) return <FaHandshake />;
  if (path.includes("advance")) return <FaCreditCard />;
  if (path.includes("claims")) return <FaNotesMedical />;
  if (path.includes("payroll")) return <FaWallet />;
  if (path.includes("financial")) return <FaLandmark />;
  if (path.includes("system-control")) return <FaCog />;
  if (path.includes("inventory") || name.includes("Inventory")) return <FaBoxes />;
  if (path.includes("credential")) return <FaKey />;
  if (path.includes("face-enrollment")) return <FaUser />;
  if (path.includes("my-documents") || name.includes("My Documents")) return <FaIdCard />;
  if (path.endsWith("/inbox") || name === "Inbox") return <FaInbox />;
  if (path.includes("files") || path.includes("formats")) return <FaFileAlt />;
  if (path.includes("add-employee") || name.includes("Add Employee")) return <FaUserPlus />;
  if (path.includes("employee-list")) return <FaListAlt />;
  if (path.includes("departments")) return <FaUsers />;
  if (path.includes("manage-") || path.includes("shift")) return <FaEdit />;
  if (path.includes("monthly") || path.includes("summary") || path.includes("tungsten") || path.includes("presence")) {
    return <FaFileAlt />;
  }
  return <FaClipboardList />;
}

const PREFETCH_PATHS = [
  "/employee-dashboard",
  "/employee-dashboard/my-team",
  "/employee-dashboard/my-info",
  "/employee-dashboard/my-documents",
  "/employee-dashboard/inbox",
  "/employee-dashboard/leave-ledger",
  "/employee-dashboard/generate-ticket",
  "/employee-dashboard/my-tickets",
  "/employee-dashboard/time",
  "/employee-dashboard/attendance",
  "/employee-dashboard/leave",
  "/employee-dashboard/summaries",
  "/employee-dashboard/summaries/break",
  "/employee-dashboard/summaries/prayer",
  "/employee-dashboard/summaries/meeting",
  "/employee-dashboard/monthly-attendance",
  "/employee-dashboard/tickets",
  "/employee-dashboard/employee-list",
  "/employee-dashboard/formats-library",
  "/employee-dashboard/employee-files",
  "/employee-dashboard/employee-document-checklist",
];

type NavDropdownDef = {
  key: string;
  name: string;
  icon: React.ReactNode;
  items: NavTab[];
};

/** Former Requests-dropdown pages — now flat top-level sidebar items. */
function isStandaloneRequestPage(tab: NavTab) {
  const p = pathBase(tab.path);
  return (
    p === "/employee-dashboard/leave-ledger" ||
    p === "/employee-dashboard/loan-advance" ||
    p === "/employee-dashboard/my-tickets"
  );
}

function isAttendanceTab(tab: NavTab) {
  const p = pathBase(tab.path);
  if (p === "/employee-dashboard/summaries") return true;
  if (p.startsWith("/employee-dashboard/summaries/")) return true;
  if (p === "/employee-dashboard/manage-attendance") return true;
  if (p === "/employee-dashboard/manage-breaks") return true;
  if (p === "/employee-dashboard/monthly-attendance") return true;
  return false;
}

function isShiftsTab(tab: NavTab) {
  const p = pathBase(tab.path);
  return (
    p === "/employee-dashboard/shift-scheduler" ||
    p === "/employee-dashboard/shift-management"
  );
}

function isOnboardTab(tab: NavTab) {
  const p = pathBase(tab.path);
  return (
    p === "/employee-dashboard/add-employee" ||
    p === "/employee-dashboard/employee-list" ||
    p === "/employee-dashboard/face-enrollment"
  );
}

function isReportsTab(tab: NavTab) {
  return pathBase(tab.path).startsWith("/employee-dashboard/reports");
}

function isFinanceTab(tab: NavTab) {
  const p = pathBase(tab.path);
  // Loan & Advance is a top-level item — Finance only keeps legacy redirect paths
  return (
    p === "/employee-dashboard/advance" ||
    p === "/employee-dashboard/loan"
  );
}

function isPayrollTab(tab: NavTab) {
  const p = pathBase(tab.path);
  return (
    p === "/employee-dashboard/monthly-payroll" ||
    p === "/employee-dashboard/commission-incentives" ||
    p === "/employee-dashboard/deduction-fines" ||
    p === "/employee-dashboard/claims" ||
    p === "/employee-dashboard/salary-disbursement"
  );
}

function displayTabName(tab: NavTab) {
  const p = pathBase(tab.path);
  if (p === "/employee-dashboard/summaries" || p.startsWith("/employee-dashboard/summaries/")) {
    return "Summaries";
  }
  if (tab.name === "Leaves") return "Leave";
  return tab.name;
}

function isSummariesHubPath(path: string) {
  const p = pathBase(path);
  return p === "/employee-dashboard/summaries" || p.startsWith("/employee-dashboard/summaries/");
}

function takeMatching(tabs: NavTab[], pred: (t: NavTab) => boolean, used: Set<string>) {
  const out: NavTab[] = [];
  for (const t of tabs) {
    if (used.has(t.path)) continue;
    if (!pred(t)) continue;
    out.push(t);
    used.add(t.path);
  }
  return out;
}

function buildManualHrNav(tabs: NavTab[]): {
  top: NavTab[];
  dropdowns: NavDropdownDef[];
  rest: NavTab[];
} {
  const used = new Set<string>();
  const top: NavTab[] = [];
  for (const path of [
    "/employee-dashboard",
    "/employee-dashboard/my-info",
    "/employee-dashboard/my-documents",
    "/employee-dashboard/inbox",
    "/employee-dashboard/my-team",
  ]) {
    const hit = tabs.find((t) => t.path === path);
    if (hit) {
      top.push(hit);
      used.add(hit.path);
    }
  }

  // Leave Ledger / Loan & Advance / My Ticket Inbox — top-level (no Requests parent).
  const standaloneOrder = [
    "/employee-dashboard/leave-ledger",
    "/employee-dashboard/loan-advance",
    "/employee-dashboard/my-tickets",
  ];
  for (const path of standaloneOrder) {
    let hit =
      tabs.find((t) => pathBase(t.path) === path && !used.has(t.path)) ||
      null;
    if (!hit && path === "/employee-dashboard/loan-advance") {
      hit = LOAN_ADVANCE_TAB;
    }
    if (!hit) {
      hit =
        BASE_EMPLOYEE_TABS.find((t) => pathBase(t.path) === path) || null;
    }
    if (hit && !used.has(hit.path)) {
      top.push({ ...hit, icon: hit.icon || iconForPath(hit.path, hit.name) });
      used.add(hit.path);
    }
  }
  if (!used.has(LOAN_ADVANCE_TAB.path)) {
    top.push(LOAN_ADVANCE_TAB);
    used.add(LOAN_ADVANCE_TAB.path);
  }
  // Mark any other matches so they are not duplicated later
  for (const t of tabs) {
    if (isStandaloneRequestPage(t)) used.add(t.path);
  }

  // Admin-style: one Summaries hub (page dropdown switches Attendance/Break/Prayer/…)
  // plus Manage Attendance / Manage Breaks — not separate summary sidebar tabs.
  const attendanceCollected = takeMatching(tabs, isAttendanceTab, used);
  const hasSummaryAccess = attendanceCollected.some((t) => isSummariesHubPath(t.path));
  const attendanceRaw: NavTab[] = [];
  if (hasSummaryAccess) {
    attendanceRaw.push({
      name: "Summaries",
      path: "/employee-dashboard/summaries",
      icon: <FaClipboardList />,
    });
  }
  for (const t of attendanceCollected) {
    const p = pathBase(t.path);
    if (isSummariesHubPath(t.path)) continue;
    if (
      p === "/employee-dashboard/manage-attendance" ||
      p === "/employee-dashboard/manage-breaks" ||
      p === "/employee-dashboard/monthly-attendance"
    ) {
      attendanceRaw.push(t);
    }
  }
  const attendanceOrder = [
    "/employee-dashboard/summaries",
    "/employee-dashboard/manage-attendance",
    "/employee-dashboard/manage-breaks",
    "/employee-dashboard/monthly-attendance",
  ];
  attendanceRaw.sort((a, b) => {
    const ai = attendanceOrder.indexOf(pathBase(a.path));
    const bi = attendanceOrder.indexOf(pathBase(b.path));
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });

  const shifts = takeMatching(tabs, isShiftsTab, used);
  const shiftsOrder = [
    "/employee-dashboard/shift-scheduler",
    "/employee-dashboard/shift-management",
  ];
  shifts.sort(
    (a, b) =>
      shiftsOrder.indexOf(pathBase(a.path)) - shiftsOrder.indexOf(pathBase(b.path)),
  );

  // Admin-style Onboard: always offer Add Employee + Employee List + Face Enrollment
  // when any people/onboard tab is available (list alone used to hide Add Employee).
  const onboardCollected = takeMatching(tabs, isOnboardTab, used);
  const onboardWanted: NavTab[] = [
    {
      name: "Add Employee",
      path: "/employee-dashboard/add-employee",
      icon: <FaUserPlus />,
    },
    {
      name: "Employee List",
      path: "/employee-dashboard/employee-list",
      icon: <FaListAlt />,
    },
    {
      name: "Face Enrollment",
      path: "/employee-dashboard/face-enrollment",
      icon: <FaUser />,
    },
  ];
  const onboard: NavTab[] = [];
  if (onboardCollected.length > 0) {
    for (const want of onboardWanted) {
      const hit =
        onboardCollected.find((t) => pathBase(t.path) === want.path) ||
        tabs.find((t) => pathBase(t.path) === want.path);
      onboard.push(hit || want);
      used.add(want.path);
    }
  }

  const finance = takeMatching(tabs, isFinanceTab, used);
  const financeOrder = [
    "/employee-dashboard/loan-advance",
    "/employee-dashboard/advance",
    "/employee-dashboard/loan",
  ];
  finance.sort(
    (a, b) =>
      financeOrder.indexOf(pathBase(a.path)) - financeOrder.indexOf(pathBase(b.path)),
  );

  const payroll = takeMatching(tabs, isPayrollTab, used);
  const payrollOrder = [
    "/employee-dashboard/monthly-payroll",
    "/employee-dashboard/commission-incentives",
    "/employee-dashboard/deduction-fines",
    "/employee-dashboard/claims",
    "/employee-dashboard/salary-disbursement",
  ];
  payroll.sort(
    (a, b) =>
      payrollOrder.indexOf(pathBase(a.path)) - payrollOrder.indexOf(pathBase(b.path)),
  );

  const dropdowns: NavDropdownDef[] = [];
  if (attendanceRaw.length) {
    dropdowns.push({
      key: "attendance",
      name: "Attendance",
      icon: <FaClipboardList />,
      items: attendanceRaw,
    });
  }
  if (shifts.length) {
    dropdowns.push({
      key: "shifts",
      name: "Shifts",
      icon: <FaCalendarCheck />,
      items: shifts,
    });
  }
  if (onboard.length) {
    dropdowns.push({
      key: "onboard",
      name: "Onboard",
      icon: <FaUserPlus />,
      items: onboard,
    });
  }
  if (finance.length) {
    dropdowns.push({
      key: "finance",
      name: "Finance",
      icon: <FaLandmark />,
      items: finance,
    });
  }
  if (payroll.length) {
    dropdowns.push({
      key: "payroll",
      name: "Payroll",
      icon: <FaWallet />,
      items: payroll,
    });
  }
  const reports = takeMatching(tabs, isReportsTab, used);
  if (reports.length) {
    dropdowns.push({
      key: "reports",
      name: "Reports",
      icon: <FaChartBar />,
      items: reports,
    });
  }

  const preferredFlat = [
    "/employee-dashboard/system-control",
  ];
  const restPreferred: NavTab[] = [];
  for (const p of preferredFlat) {
    const hit = tabs.find((t) => pathBase(t.path) === p && !used.has(t.path));
    if (hit) {
      restPreferred.push(hit);
      used.add(hit.path);
    }
  }
  const rest = [
    ...restPreferred,
    ...tabs.filter((t) => !used.has(t.path)),
  ];

  return { top, dropdowns, rest };
}

function EmployeeSidebarNav({ tabs }: { tabs: NavTab[] }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [query, setQuery] = React.useState("");
  const [openMap, setOpenMap] = React.useState<Record<string, boolean>>({});

  const { top, dropdowns, rest } = React.useMemo(() => buildManualHrNav(tabs), [tabs]);
  const q = query.trim().toLowerCase();
  const match = (name: string) => !q || name.toLowerCase().includes(q);

  React.useEffect(() => {
    setOpenMap((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const d of dropdowns) {
        const active = d.items.some((t) => navTabIsActive(pathname, searchParams, t.path));
        if (active && !next[d.key]) {
          next[d.key] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [pathname, searchParams, dropdowns]);

  const renderFlatLink = (tab: NavTab, label?: string) => {
    const isActive = navTabIsActive(pathname, searchParams, tab.path);
    const name = label || displayTabName(tab);
    return (
      <Link
        key={tab.path}
        href={tab.path}
        prefetch={false}
        className={
          isActive
            ? `${styles.navItem} ${styles.navItemActive} ${empStyles.navItemPdf} ${empStyles.navItemPdfActive}`
            : `${styles.navItem} ${empStyles.navItemPdf}`
        }
        onClick={(e) => {
          if (isActive) e.preventDefault();
        }}
      >
        <span className={`${styles.navIcon} ${empStyles.navIconPdf}`}>{tab.icon}</span>
        {tab.name === "Employee Dashboard" ? (
          <span className={`${empStyles.navLabelPdf} ${empStyles.navLabelStacked}`}>
            <span className={empStyles.navLabelLine}>Employee</span>
            <span className={empStyles.navLabelLine}>Dashboard</span>
          </span>
        ) : (
          <span className={empStyles.navLabelPdf}>{name}</span>
        )}
      </Link>
    );
  };

  const renderDropdown = (def: NavDropdownDef) => {
    const items = q
      ? def.items.filter((t) => match(displayTabName(t)) || match(def.name))
      : def.items;
    if (!items.length) return null;
    const isOpen = q ? true : Boolean(openMap[def.key]);
    const childActive = items.some((t) => navTabIsActive(pathname, searchParams, t.path));

    return (
      <div key={def.key} className={empStyles.navDropdownBlock}>
        <div
          className={`${styles.navItem} ${empStyles.navItemPdf} ${
            isOpen || childActive ? styles.navItemOpen : ""
          }`}
          onClick={() => setOpenMap((m) => ({ ...m, [def.key]: !m[def.key] }))}
          role="button"
          tabIndex={0}
          aria-expanded={isOpen}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setOpenMap((m) => ({ ...m, [def.key]: !m[def.key] }));
            }
          }}
        >
          <span className={`${styles.navIcon} ${empStyles.navIconPdf}`}>{def.icon}</span>
          <span className={empStyles.navLabelPdf}>{def.name}</span>
          <span className={styles.navChevron}>
            {isOpen ? <FiChevronDown /> : <FiChevronRight />}
          </span>
        </div>
        {isOpen ? (
          <div className={empStyles.navDropdownPanel}>
            {items.map((sub) => {
              const isActive = navTabIsActive(pathname, searchParams, sub.path);
              const label = displayTabName(sub);
              return (
                <Link
                  key={sub.path}
                  href={sub.path}
                  prefetch={false}
                  className={
                    isActive
                      ? `${empStyles.navSubItem} ${empStyles.navSubItemActive}`
                      : empStyles.navSubItem
                  }
                  onClick={(e) => {
                    if (isActive) e.preventDefault();
                  }}
                >
                  <span className={empStyles.navSubIcon}>{sub.icon}</span>
                  <span className={empStyles.navSubLabel}>{label}</span>
                </Link>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  };

  const topVisible = top.filter((t) => match(displayTabName(t)));
  const dropdownsVisible = dropdowns.filter(
    (d) => match(d.name) || d.items.some((t) => match(displayTabName(t))),
  );
  const restVisible = rest.filter((t) => match(displayTabName(t)));

  return (
    <div className={empStyles.sidebarNavShell}>
      <label className={empStyles.sidebarSearch}>
        <FaSearch className={empStyles.sidebarSearchIcon} aria-hidden />
        <input
          type="search"
          className={empStyles.sidebarSearchInput}
          placeholder="Search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search"
        />
      </label>
      <nav className={`${styles.nav} ${styles.navEmployee} ${empStyles.sidebarNav}`}>
        {topVisible.map((tab) => renderFlatLink(tab))}
        {dropdownsVisible.map((d) => renderDropdown(d))}
        {restVisible.map((tab) => renderFlatLink(tab))}

        {q &&
        topVisible.length === 0 &&
        dropdownsVisible.length === 0 &&
        restVisible.length === 0 ? (
          <p className={empStyles.sidebarSearchEmpty}>No tabs match “{query.trim()}”</p>
        ) : null}
      </nav>
    </div>
  );
}

export default function EmployeeDashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [employeeName, setEmployeeName] = React.useState<string>("");
  const [medicalPackage, setMedicalPackage] = React.useState<MedicalPackageId | null>(
    null,
  );
  const [employeeId, setEmployeeId] = React.useState<string>("");
  const [employeePseudonym, setEmployeePseudonym] = React.useState<string>("");
  const isDashboardHome = pathname === "/employee-dashboard";
  const [accessTabs, setAccessTabs] = React.useState<NavTab[]>([]);

  // Prefetch common routes after first paint — don't contend with clock/menu APIs.
  React.useEffect(() => {
    const idle =
      typeof window !== "undefined" && "requestIdleCallback" in window
        ? (
            window as Window & {
              requestIdleCallback: (
                cb: () => void,
                opts?: { timeout: number },
              ) => number;
            }
          ).requestIdleCallback
        : null;
    const run = () => {
      for (const path of PREFETCH_PATHS) {
        try {
          router.prefetch(path);
        } catch {
          /* ignore */
        }
      }
    };
    // Home clock/attendance first — prefetch only after a longer idle window.
    const id = idle ? idle(run, { timeout: 8000 }) : window.setTimeout(run, 3500);
    return () => {
      if (idle && typeof id === "number") {
        (
          window as Window & { cancelIdleCallback?: (id: number) => void }
        ).cancelIdleCallback?.(id);
      } else {
        window.clearTimeout(id as number);
      }
    };
  }, [router]);

  React.useLayoutEffect(() => {
    const loginId = localStorage.getItem("loginId");
    if (!loginId) {
      window.location.href = "/auth";
      return;
    }
    const cachedId = localStorage.getItem("employeeId");
    const cachedName = sanitizeEmployeeDisplayName(
      localStorage.getItem("employeeName"),
      "",
    );
    const cachedPseudo = String(localStorage.getItem("employeePseudonym") || "").trim();
    // Prefer numeric employeeId so home clock mounts immediately on refresh.
    setEmployeeId(
      cachedId && /^\d+$/.test(cachedId) ? cachedId : loginId,
    );
    if (cachedName) setEmployeeName(cachedName);
    if (cachedPseudo) setEmployeePseudonym(cachedPseudo);
  }, []);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const loginId = localStorage.getItem("loginId");
    if (!loginId) return;

    const cachedId = localStorage.getItem("employeeId") || "";
    let apiUrl = "/api/hrm_employees?";
    if (cachedId && /^\d+$/.test(cachedId)) {
      apiUrl += `employeeId=${encodeURIComponent(cachedId)}`;
    } else if (loginId.includes("@")) {
      apiUrl += `email=${encodeURIComponent(loginId)}`;
    } else if (/^\d+$/.test(loginId)) {
      apiUrl += `employeeId=${encodeURIComponent(loginId)}`;
    } else {
      apiUrl += `username=${encodeURIComponent(loginId)}`;
    }

    // Single identity fetch (was dual Promise.all on every reload).
    fetch(apiUrl, { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.employee) {
          const trimmedName = sanitizeEmployeeDisplayName(
            employeeDisplayNameFromRecord(data.employee),
            "Employee",
          );
          const empId = String(data.employee.id || data.employee.employee_id || loginId);
          const pseudo = String(data.employee.pseudonym || "").trim();
          setEmployeeName(trimmedName);
          setEmployeeId(empId);
          if (pseudo) setEmployeePseudonym(pseudo);
          markEmployeePortal(empId, trimmedName);
          try {
            localStorage.setItem("employeeName", trimmedName);
            if (/^\d+$/.test(empId)) localStorage.setItem("employeeId", empId);
            if (pseudo) localStorage.setItem("employeePseudonym", pseudo);
          } catch {
            /* ignore */
          }
        } else {
          setEmployeeName((prev) => sanitizeEmployeeDisplayName(prev, "Employee"));
        }
      })
      .catch(() => {
        setEmployeeName((prev) => sanitizeEmployeeDisplayName(prev, "Employee"));
      });
  }, []);

  // Medical package badge — defer so clock/menu APIs win first paint.
  React.useEffect(() => {
    if (!employeeId || !/^\d+$/.test(employeeId)) {
      setMedicalPackage(null);
      return;
    }
    let cancelled = false;
    let idleId: number | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      fetch(`/api/employee_salaries?employeeId=${encodeURIComponent(employeeId)}`, {
        cache: "no-store",
      })
        .then((r) => r.json())
        .then((data) => {
          if (cancelled) return;
          setMedicalPackage(normalizeMedicalPackage(data?.salary?.medical_package));
        })
        .catch(() => {
          if (!cancelled) setMedicalPackage(null);
        });
    };
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      idleId = window.requestIdleCallback(load, { timeout: 3000 });
    } else {
      timeoutId = setTimeout(load, 900);
    }
    return () => {
      cancelled = true;
      if (idleId !== undefined && typeof window !== "undefined" && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [employeeId]);

  // Keep Interact Guard agent bound — defer first push so it doesn't fight clock APIs.
  React.useEffect(() => {
    if (!employeeId || !/^\d+$/.test(employeeId)) return;
    const push = () => {
      void syncInteractGuardBind({
        employeeId,
        employeeName: employeeName || localStorage.getItem("employeeName"),
        pseudonym:
          employeePseudonym || localStorage.getItem("employeePseudonym") || null,
      });
    };
    const timeoutId = window.setTimeout(push, 1200);
    const id = window.setInterval(push, 60_000);
    return () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(id);
    };
  }, [employeeId, employeeName, employeePseudonym]);

  // Paint cached permission links immediately (no empty sidebar flash), then refresh.
  React.useLayoutEffect(() => {
    if (!employeeId || !/^\d+$/.test(employeeId)) {
      setAccessTabs([]);
      return;
    }
    const cached = readCachedAccessTabs(employeeId);
    if (cached.length) setAccessTabs(cached);
  }, [employeeId]);

  // System Control permissions → extra sidebar links for this employee.
  React.useEffect(() => {
    if (!employeeId || !/^\d+$/.test(employeeId)) {
      setAccessTabs([]);
      return;
    }
    let cancelled = false;
    fetchAccessControlMe(employeeId)
      .then((data) => {
        if (cancelled || !data?.success) return;
        const menu = Array.isArray(data.menu) ? data.menu : [];
        const perms = Array.isArray(data.permissions) ? data.permissions : [];
        const tabs = buildAccessTabsFromPayload(
          menu as MenuItem[],
          perms as string[],
        );
        setAccessTabs(tabs);
        writeAccessMenuCache(
          employeeId,
          menu as MenuItem[],
          perms as string[],
          String((data as { role?: { slug?: string } }).role?.slug || ""),
        );
      })
      .catch(() => {
        // Keep cached tabs on network error — don't wipe sidebar.
        if (!cancelled && readCachedAccessTabs(employeeId).length === 0) {
          setAccessTabs([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [employeeId, router]);

  const employeeTabs = React.useMemo(() => {
    const ticketInbox = accessTabs.filter((t) => t.path === "/employee-dashboard/tickets");
    const rest = accessTabs.filter(
      (t) =>
        t.path !== "/employee-dashboard/my-team" &&
        t.path !== "/employee-dashboard/my-documents" &&
        t.path !== "/employee-dashboard/inbox" &&
        t.path !== "/employee-dashboard/tickets" &&
        pathBase(t.path) !== "/employee-dashboard/loan-advance",
    );
    const tabByPath = (path: string) =>
      BASE_EMPLOYEE_TABS.find((tab) => tab.path === path) || null;
    // Leave Ledger / Loan & Advance / My Ticket Inbox are top-level sidebar items.
    return [
      tabByPath("/employee-dashboard"),
      tabByPath("/employee-dashboard/my-info"),
      tabByPath("/employee-dashboard/my-documents"),
      tabByPath("/employee-dashboard/inbox"),
      tabByPath("/employee-dashboard/my-team"),
      tabByPath("/employee-dashboard/loan-advance"),
      tabByPath("/employee-dashboard/leave-ledger"),
      tabByPath("/employee-dashboard/my-tickets"),
      ...ticketInbox,
      ...rest,
    ].filter((tab): tab is NavTab => Boolean(tab));
  }, [accessTabs]);

  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [navPeek, setNavPeek] = React.useState(false);
  const [isDesktopNav, setIsDesktopNav] = React.useState(true);
  const [employeeAvatar, setEmployeeAvatar] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 901px)");
    const sync = () => setIsDesktopNav(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const sidebarVisible = isDesktopNav ? navPeek : sidebarOpen;
  const contentPushed = isDesktopNav && navPeek;

  React.useEffect(() => {
    if (!employeeId) return;
    let idleId: number | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const load = () => {
      if (cancelled) return;
      void fetchShellBranding()
        .then((branding) => {
          if (!cancelled) setEmployeeAvatar(branding.employeeAvatars[employeeId] ?? null);
        })
        .catch(() => {
          /* keep placeholder */
        });
    };
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      idleId = window.requestIdleCallback(load, { timeout: 2500 });
    } else {
      timeoutId = setTimeout(load, 400);
    }
    return () => {
      cancelled = true;
      if (idleId !== undefined && typeof window !== "undefined" && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [employeeId]);

  React.useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  const initials = (employeeName || "E")
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <EmployeeShellProvider>
    <EmployeeSessionProvider
      employeeId={employeeId}
      employeeName={employeeName || "Employee"}
      setEmployeeId={setEmployeeId}
      setEmployeeName={setEmployeeName}
    >
    <div className={`${styles.layout} ${empStyles.noTopbar} ${empStyles.modernShell}`}>
      {sidebarOpen && !isDesktopNav ? (
        <div
          className={styles.sidebarOverlay}
          onClick={() => setSidebarOpen(false)}
          aria-hidden
        />
      ) : null}

      <div
        className={`${empStyles.sidebarDock} ${sidebarVisible ? empStyles.sidebarDockOpen : ""}`}
        onMouseEnter={() => {
          if (isDesktopNav) setNavPeek(true);
        }}
        onMouseLeave={() => {
          if (isDesktopNav) setNavPeek(false);
        }}
      >
        <div className={empStyles.sidebarRail} aria-hidden title="Hover to open menu" />
        <aside
          className={`${styles.sidebar} ${empStyles.sidebarFull} ${empStyles.sidebarPdf} ${empStyles.sidebarSlide} ${
            sidebarVisible ? empStyles.sidebarSlideIn : ""
          } ${sidebarOpen && !isDesktopNav ? styles.sidebarOpen : ""}`}
        >
          <div className={empStyles.sidebarBrand}>
            <InteractGlobeLogo className={empStyles.sidebarGlobe} />
            <div className={empStyles.sidebarBrandText}>
              <span className={empStyles.sidebarBrandName}>INTERACT</span>
              <span className={empStyles.sidebarBrandSub}>GLOBAL</span>
            </div>
          </div>

          <React.Suspense
            fallback={
              <nav className={`${styles.nav} ${styles.navEmployee} ${empStyles.sidebarNav}`}>
                {employeeTabs.map((tab, idx) => (
                  <Link
                    key={tab.path || idx}
                    href={tab.path}
                    prefetch
                    className={`${styles.navItem} ${empStyles.navItemPdf}`}
                  >
                    <span className={`${styles.navIcon} ${empStyles.navIconPdf}`}>{tab.icon}</span>
                    <span className={empStyles.navLabelPdf}>{tab.name}</span>
                  </Link>
                ))}
              </nav>
            }
          >
            <EmployeeSidebarNav tabs={employeeTabs} />
          </React.Suspense>
        </aside>
      </div>

      <div
        className={`${styles.contentArea} ${empStyles.contentFull} ${empStyles.contentModern} ${
          contentPushed ? empStyles.contentPushed : ""
        }`}
      >
        {isDashboardHome ? (
          <div className={empStyles.heroStrip}>
            <div className={empStyles.heroStripInner}>
              <header className={empStyles.hero}>
                <div className={empStyles.heroLeft}>
                  <button
                    type="button"
                    className={empStyles.mobileMenuBtn}
                    aria-label="Toggle menu"
                    onClick={() => setSidebarOpen((open) => !open)}
                  >
                    &#9776;
                  </button>
                  <div className={empStyles.heroMain}>
                    <h1 className={empStyles.heroTitle}>
                      {greetingLabel()},{" "}
                      <span className={empStyles.heroNameAccent}>{employeeName || "Employee"}!</span>
                      <MedicalPackageBadge packageId={medicalPackage} size="md" />
                    </h1>
                  </div>
                </div>

                <div className={empStyles.heroRight}>
                  <HeroSearch />
                  <NotificationBell employeeId={employeeId} />
                  <EmployeeProfileMenu
                    employeeId={employeeId}
                    onAvatarUpdated={(dataUrl) => setEmployeeAvatar(dataUrl)}
                  />
                </div>
              </header>
            </div>
          </div>
        ) : (
          <div className={empStyles.subPageBar}>
            <button
              type="button"
              className={empStyles.mobileMenuBtn}
              aria-label="Toggle menu"
              onClick={() => setSidebarOpen((open) => !open)}
            >
              &#9776;
            </button>
            <div className={empStyles.subPageProfile}>
              <EmployeeAvatar
                name={employeeName || "Employee"}
                initials={initials}
                photo={employeeAvatar}
                size="sm"
              />
              <span>{employeeName || "Employee"}</span>
              <MedicalPackageBadge packageId={medicalPackage} size="sm" />
              <NotificationBell employeeId={employeeId} />
              <EmployeeProfileMenu
                employeeId={employeeId}
                onAvatarUpdated={(dataUrl) => setEmployeeAvatar(dataUrl)}
              />
            </div>
          </div>
        )}

        <main className={`${styles.main} ${empStyles.employeeMain}`}>{children}</main>
        <InboxToastHost employeeId={employeeId} />
        {employeeId && /^\d+$/.test(employeeId) ? (
          <DeferredGuardPresence
            employeeId={employeeId}
            employeeName={employeeName || "Employee"}
          />
        ) : null}
      </div>
    </div>
    </EmployeeSessionProvider>
    </EmployeeShellProvider>
  );
}
