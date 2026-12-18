"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import Link from "next/link";
import { useEffect, useMemo, useState, useRef } from "react";
import Image from "next/image";
import { supabase } from "../lib/supabase";
import { authCallbackUrl, resetPasswordUrl } from "@/lib/app-url";
import { parseResendCooldownMs, translateAuthError } from "@/lib/auth-errors";
import { fetchCurrentUserProfile, rememberSignupDraft, syncProfileFromMetadata } from "@/lib/profile-sync";
import {
  activeConfigItems,
  getCaseTypeLabelFromConfig,
  getCategoryLabel,
  type TicketConfigItem,
} from "@/lib/ticket-config";
import {
  findCategoryByCode,
  getCategoryFormTemplate,
  validateCategoryTicketForm,
} from "@/lib/ticket-form-templates";
import {
  ticketMatchesOrderQuery,
  ticketMatchesSearchQuery,
  ticketMatchesTicketNumberQuery,
} from "@/lib/ticket-search";
import { useTicketConfig } from "@/lib/use-ticket-config";
import { parseTicketContent } from "@/lib/ticket-content";
import { formatTicketNumber } from "@/lib/ticket-number";

const PENDING_EMAIL_KEY = "ticketing_pending_confirmation_email";
const RESEND_COOLDOWN_KEY = "ticketing_resend_cooldown_until";

function getResendCooldownSeconds(until: number): number {
  if (until <= Date.now()) return 0;
  return Math.ceil((until - Date.now()) / 1000);
}

function collapseEmailThreadDuplicates(items: any[]): any[] {
  const byThreadId = new Map<string, any>();
  const withoutThread: any[] = [];

  for (const ticket of items) {
    const parsed = parseTicketContent(ticket);
    const threadId = parsed.threadId?.trim();

    if (parsed.channel === "email" && threadId) {
      const existing = byThreadId.get(threadId);
      if (!existing) {
        byThreadId.set(threadId, ticket);
        continue;
      }

      const existingCreatedAt = new Date(existing.created_at ?? 0).getTime();
      const currentCreatedAt = new Date(ticket.created_at ?? 0).getTime();

      // Mantiene il ticket email più vecchio del thread, che è quello canonico usato dall'ingest.
      if (currentCreatedAt < existingCreatedAt) {
        byThreadId.set(threadId, ticket);
      }
      continue;
    }

    withoutThread.push(ticket);
  }

  const merged = [...withoutThread, ...Array.from(byThreadId.values())];
  return merged.sort((a, b) => {
    const aCreatedAt = new Date(a.created_at ?? 0).getTime();
    const bCreatedAt = new Date(b.created_at ?? 0).getTime();
    return bCreatedAt - aCreatedAt;
  });
}

function sortTicketsOldestFirst<T extends { created_at?: string | null }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const aCreatedAt = new Date(a.created_at ?? 0).getTime();
    const bCreatedAt = new Date(b.created_at ?? 0).getTime();
    return aCreatedAt - bCreatedAt;
  });
}

export default function Home() {
  const { categories, caseTypes } = useTicketConfig();
  const activeCategories = activeConfigItems(categories);
  const activeCaseTypes = activeConfigItems(caseTypes);
  const [user, setUser] = useState<any>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [pendingConfirmationEmail, setPendingConfirmationEmail] = useState("");
  const [resendLoading, setResendLoading] = useState(false);
  const [resendCooldownUntil, setResendCooldownUntil] = useState(0);
  const [, setResendTick] = useState(0);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [priority, setPriority] = useState("medium");
  const [orderReference, setOrderReference] = useState("");
  const [shippingInfo, setShippingInfo] = useState("");
  const [deliveryInfo, setDeliveryInfo] = useState("");
  const [documentsNote, setDocumentsNote] = useState("");
  const [tickets, setTickets] = useState<any[]>([]);
  const [assignableUsers, setAssignableUsers] = useState<any[]>([]);
  const [selectedTicket, setSelectedTicket] = useState<any>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [filterCategory, setFilterCategory] = useState("all");
  const [filterPriority, setFilterPriority] = useState("all");
  const [filterCaseType, setFilterCaseType] = useState("all");
  const [filterAssignedTo, setFilterAssignedTo] = useState("all");
  const [filterOpenedBy, setFilterOpenedBy] = useState("all");
  const [filterCompany, setFilterCompany] = useState("all");
  const [filterSearchQuery, setFilterSearchQuery] = useState("");
  const [filterTicketNumber, setFilterTicketNumber] = useState("");
  const [filterOrderReference, setFilterOrderReference] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [handoffNote, setHandoffNote] = useState("");
  const [kpiStartDate, setKpiStartDate] = useState(() => {
    const now = new Date();
    const start = new Date(now);
    start.setDate(now.getDate() - 30);
    return start.toISOString().slice(0, 10);
  });
  const [kpiEndDate, setKpiEndDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [slaHours, setSlaHours] = useState("24");
  const [operatorPerformance, setOperatorPerformance] = useState<any[]>([]);
  const [kpiLoading, setKpiLoading] = useState(false);
  const [currentProfile, setCurrentProfile] = useState<any>(null);
  const [profileNameById, setProfileNameById] = useState<Record<string, string>>({});
  const [profileCompanyById, setProfileCompanyById] = useState<Record<string, string>>({});
  const [closedInfoByTicketId, setClosedInfoByTicketId] = useState<
    Record<string, { closedByName: string; closedAt: string }>
  >({});
  const [autoReplyTemplates, setAutoReplyTemplates] = useState<any[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [templateEditorTitle, setTemplateEditorTitle] = useState("");
  const [templateEditorBody, setTemplateEditorBody] = useState("");
  const [templateEditorEnabled, setTemplateEditorEnabled] = useState(false);
  const [templateEditorPurpose, setTemplateEditorPurpose] = useState("compose");
  const [autoReplyTemplateLoading, setAutoReplyTemplateLoading] = useState(false);
  const [autoReplyTemplateSaving, setAutoReplyTemplateSaving] = useState(false);
  const [showTemplateManager, setShowTemplateManager] = useState(false);
  const [showSlaManager, setShowSlaManager] = useState(false);
  const [showOperatorPerformance, setShowOperatorPerformance] = useState(false);
  const [slaPolicies, setSlaPolicies] = useState<any[]>([]);
  const [slaPoliciesLoading, setSlaPoliciesLoading] = useState(false);
  const [slaPoliciesSaving, setSlaPoliciesSaving] = useState(false);
  const [selectedSlaPolicyId, setSelectedSlaPolicyId] = useState<number | null>(null);
  const [slaEditorName, setSlaEditorName] = useState("");
  const [slaEditorPriority, setSlaEditorPriority] = useState("100");
  const [slaEditorWeekdays, setSlaEditorWeekdays] = useState("1,2,3,4,5");
  const [slaEditorStartTime, setSlaEditorStartTime] = useState("09:00:00");
  const [slaEditorEndTime, setSlaEditorEndTime] = useState("18:00:00");
  const [slaEditorHours, setSlaEditorHours] = useState("8");
  const [slaEditorCategory, setSlaEditorCategory] = useState("");
  const [slaEditorTicketPriority, setSlaEditorTicketPriority] = useState("");
  const [slaEditorTemplateId, setSlaEditorTemplateId] = useState("");
  const [slaEditorEnabled, setSlaEditorEnabled] = useState(true);
  const [showOnlyCriticalUrgent, setShowOnlyCriticalUrgent] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({
    in_progress: false,
    assigned: false,
    waiting: false,
    unassigned: false,
    closed: false,
  });
  const notificationRef = useRef<HTMLDivElement>(null);
  const profileAlertShownFor = useRef<string | null>(null);

  const selectedCategory =
    findCategoryByCode(categories, category) ??
    findCategoryByCode(activeCategories, category);
  const selectedFormTemplate = getCategoryFormTemplate(selectedCategory);

  function resetCreateTicketForm() {
    setTitle("");
    setDescription("");
    setCategory("");
    setOrderReference("");
    setShippingInfo("");
    setDeliveryInfo("");
    setDocumentsNote("");
  }

  function rememberPendingEmail(value: string) {
    const normalized = value.trim().toLowerCase();
    setPendingConfirmationEmail(normalized);
    if (normalized) {
      sessionStorage.setItem(PENDING_EMAIL_KEY, normalized);
    } else {
      sessionStorage.removeItem(PENDING_EMAIL_KEY);
    }
  }

  function clearPendingEmail() {
    rememberPendingEmail("");
    sessionStorage.removeItem(RESEND_COOLDOWN_KEY);
    setResendCooldownUntil(0);
  }

  useEffect(() => {
    const storedEmail = sessionStorage.getItem(PENDING_EMAIL_KEY);
    if (storedEmail) {
      setPendingConfirmationEmail(storedEmail);
    }

    const storedCooldown = sessionStorage.getItem(RESEND_COOLDOWN_KEY);
    if (storedCooldown) {
      const until = Number(storedCooldown);
      if (!Number.isNaN(until) && until > Date.now()) {
        setResendCooldownUntil(until);
      } else {
        sessionStorage.removeItem(RESEND_COOLDOWN_KEY);
      }
    }
  }, []);

  useEffect(() => {
    if (resendCooldownUntil <= Date.now()) return;
    const timer = window.setInterval(() => setResendTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldownUntil]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const open = params.get("open");
    if (open === "sla") setShowSlaManager(true);
    if (open === "templates") setShowTemplateManager(true);
  }, []);

  useEffect(() => {
    loadAssignableUsers();

    async function bootstrapAuth() {
      const hash = window.location.hash.startsWith("#")
        ? window.location.hash.slice(1)
        : window.location.hash;
      const hashParams = new URLSearchParams(hash);
      const accessToken = hashParams.get("access_token");
      const refreshToken = hashParams.get("refresh_token");

      if (accessToken && refreshToken) {
        await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        window.history.replaceState({}, "", window.location.pathname);
      }

      const params = new URLSearchParams(window.location.search);
      const authError = params.get("auth_error");
      const { data } = await supabase.auth.getUser();

      if (!data.user && authError) {
        const messages: Record<string, string> = {
          missing_code: "Link di conferma non valido. Richiedi una nuova email.",
          confirm: "Conferma email fallita. Il link potrebbe essere scaduto.",
          config: "Errore di configurazione. Contatta il team Operations.",
        };
        alert(messages[authError] ?? "Errore durante l'autenticazione.");
        window.history.replaceState({}, "", window.location.pathname);
      }

      if (data.user) {
        clearPendingEmail();
        setUser(data.user);
        const { data: sessionData } = await supabase.auth.getSession();
        syncProfileFromMetadata(data.user);
        loadTickets(data.user, sessionData.session?.access_token);
        loadNotifications(data.user);
        if (accessToken || authError) {
          window.history.replaceState({}, "", window.location.pathname);
        }
      } else {
        setUser(null);
        setTickets([]);
        setRole("");
      }
      setAuthLoading(false);
    }

    bootstrapAuth();

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        clearPendingEmail();
        setUser(session.user);
        syncProfileFromMetadata(session.user);
        loadTickets(session.user, session.access_token);
        loadNotifications(session.user);
      } else {
        setUser(null);
        setTickets([]);
        setRole("");
      }
      setAuthLoading(false);
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (role === "team_leader") {
      loadOperatorPerformance();
      loadAutoReplyTemplates();
      loadSlaPolicies();
    }
  }, [role, tickets, assignableUsers, kpiStartDate, kpiEndDate, slaHours]);

  useEffect(() => {
    loadTicketListMetadata();
  }, [tickets]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        notificationRef.current &&
        !notificationRef.current.contains(event.target as Node)
      ) {
        setShowNotifications(false);
      }
    }
  
    document.addEventListener("mousedown", handleClickOutside);
  
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  async function signUp() {
    const first = firstName.trim();
    const last = lastName.trim();
    const company = companyName.trim();
    const signupEmail = email.trim();

    if (!first || !last) {
      alert("Inserisci nome e cognome");
      return;
    }

    if (!company) {
      alert("Inserisci il nome dell'azienda");
      return;
    }

    if (!signupEmail || !password.trim()) {
      alert("Inserisci email e password");
      return;
    }

    rememberSignupDraft({
      email: signupEmail,
      first_name: first,
      last_name: last,
      company_name: company,
    });

    const response = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: signupEmail,
        password,
        first_name: first,
        last_name: last,
        company_name: company,
      }),
    });

    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (payload.error === "already_registered") {
        alert(
          "Questa email risulta già registrata. Prova ad accedere oppure usa «Reinvia email di conferma»."
        );
        rememberPendingEmail(signupEmail);
        return;
      }

      alert(translateAuthError(String(payload.error ?? "Registrazione non riuscita")));
      return;
    }

    if (payload.status === "complete") {
      setFirstName("");
      setLastName("");
      setCompanyName("");
      clearPendingEmail();
      alert("Registrazione completata. Puoi accedere.");
      return;
    }

    rememberPendingEmail(signupEmail);
    setFirstName("");
    setLastName("");
    setCompanyName("");
    applyResendCooldown(Date.now() + 60_000);

    if (payload.emailSkipped && payload.warning) {
      alert(
        `${payload.warning}\n\nNome e azienda sono già salvati in profiles. Dopo la conferma manuale puoi fare login.`
      );
      return;
    }

    alert(
      "Registrazione avviata. Controlla la casella email (anche spam) per confermare l'account. La prima email è già stata inviata: usa «Reinvia email di conferma» solo dopo 60 secondi se non arriva nulla."
    );
  }

  function applyResendCooldown(until: number) {
    setResendCooldownUntil(until);
    sessionStorage.setItem(RESEND_COOLDOWN_KEY, String(until));
  }

  async function resendConfirmationEmail() {
    const targetEmail = (pendingConfirmationEmail || email).trim().toLowerCase();
    if (!targetEmail) {
      alert("Inserisci l'email usata in registrazione");
      return;
    }

    const cooldownSeconds = getResendCooldownSeconds(resendCooldownUntil);
    if (cooldownSeconds > 0) {
      alert(`Attendi ancora ${cooldownSeconds} secondi prima di richiedere una nuova email.`);
      return;
    }

    setResendLoading(true);
    try {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: targetEmail,
        options: { emailRedirectTo: authCallbackUrl() },
      });

      if (error) {
        const cooldownMs = parseResendCooldownMs(error.message);
        if (cooldownMs) {
          applyResendCooldown(Date.now() + cooldownMs);
        }
        alert(translateAuthError(error.message));
        return;
      }

      rememberPendingEmail(targetEmail);
      applyResendCooldown(Date.now() + 60_000);
      alert(
        "Richiesta inviata. Controlla la casella (anche spam) nei prossimi 2-3 minuti. Ricorda: con l'email gratuita di Supabase partono al massimo 2 email all'ora per tutto il progetto."
      );
    } finally {
      setResendLoading(false);
    }
  }

  async function requestPasswordReset() {
    const targetEmail = email.trim().toLowerCase();
    if (!targetEmail) {
      alert("Inserisci l'email dell'account per recuperare la password.");
      return;
    }

    const { error } = await supabase.auth.resetPasswordForEmail(targetEmail, {
      redirectTo: resetPasswordUrl(),
    });

    if (error) {
      alert(translateAuthError(error.message));
      return;
    }

    alert(
      "Email di recupero password inviata. Controlla la casella (anche spam) e segui il link per impostare una nuova password."
    );
  }

  async function signIn() {
    if (!email.trim() || !password.trim()) {
      alert("Inserisci email e password");
      return;
    }

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      const message = error.message.toLowerCase();
      if (message.includes("email not confirmed") || message.includes("not confirmed")) {
        rememberPendingEmail(email.trim());
        setAuthMode("signup");
        alert(
          "Devi prima confermare l'email. Usa «Reinvia email di conferma» qui sotto, poi clicca il link ricevuto."
        );
        return;
      }
      if (
        message.includes("invalid login credentials") ||
        message.includes("invalid") ||
        message.includes("credenzial")
      ) {
        alert("Credenziali non valide. Controlla email e password.");
      } else {
        alert(translateAuthError(error.message));
      }
      return;
    }

    if (data.user && data.session?.access_token) {
      setUser(data.user);
      await loadTickets(data.user, data.session.access_token);
      loadNotifications(data.user);
    }
  }

  async function logout() {
    await supabase.auth.signOut();
  }

  async function loadAssignableUsers() {
    const { data } = await supabase
      .from("profiles")
      .select("*")
      .in("role", ["operator", "team_leader"]);

    setAssignableUsers(data ?? []);
  }

  function getProfileDisplayName(profile: any) {
    if (!profile) return "Utente";
    const fullName = String(profile.full_name ?? "").trim();
    const composedName = `${profile.first_name ?? ""} ${profile.last_name ?? ""}`.trim();
    const genericName = String(profile.name ?? "").trim();
    return fullName || composedName || genericName || profile.email || "Utente";
  }

  async function loadTickets(currentUser: any, accessToken?: string) {
    const { profile, error } = await fetchCurrentUserProfile(currentUser, { accessToken });

    if (!profile) {
      if (profileAlertShownFor.current !== currentUser.id) {
        profileAlertShownFor.current = currentUser.id;
        alert(error ?? "Impossibile caricare il profilo. Riprova tra qualche secondo.");
      }
      return;
    }

    profileAlertShownFor.current = null;

    setRole(String(profile.role ?? ""));
    setCurrentProfile(profile);

    let query = supabase.from("tickets").select("*");

    if (profile.role === "user") {
      query = query.eq("requester_id", currentUser.id);
    }

    if (profile.role === "operator") {
      query = query.or(`assigned_to.eq.${currentUser.id},created_by.eq.${currentUser.id}`);
    }

    const { data, error: ticketsError } = await query.order("created_at", { ascending: false });

    if (ticketsError) alert(ticketsError.message);
    else setTickets(collapseEmailThreadDuplicates(data ?? []));
  }

  async function loadNotifications(currentUser: any) {
    const { data } = await supabase
      .from("notifications")
      .select("*")
      .eq("user_id", currentUser.id)
      .eq("read", false)
      .order("created_at", { ascending: false });
  
    setNotifications(data ?? []);
  }

  async function loadTicketListMetadata() {
    if (tickets.length === 0) {
      setProfileNameById({});
      setProfileCompanyById({});
      setClosedInfoByTicketId({});
      return;
    }

    const baseUserIds = tickets
      .flatMap((ticket) => [ticket.requester_id, ticket.created_by, ticket.assigned_to])
      .filter((id) => Boolean(id));
    const closedTicketIds = tickets
      .filter((ticket) => ticket.status === "closed")
      .map((ticket) => ticket.id);

    let closerEvents: any[] = [];
    if (closedTicketIds.length > 0) {
      const { data } = await supabase
        .from("ticket_events")
        .select("ticket_id, user_id, created_at")
        .in("ticket_id", closedTicketIds)
        .eq("type", "closed")
        .order("created_at", { ascending: false });
      closerEvents = data ?? [];
    }

    const allUserIds = Array.from(
      new Set([...baseUserIds, ...closerEvents.map((event) => event.user_id)].filter(Boolean))
    );
    if (allUserIds.length === 0) return;

    const { data: profiles } = await supabase
      .from("profiles")
      .select("*")
      .in("id", allUserIds);

    const names: Record<string, string> = {};
    const companies: Record<string, string> = {};
    for (const profile of profiles ?? []) {
      names[profile.id] = getProfileDisplayName(profile);
      const company = String(profile.company_name ?? "").trim();
      if (company) companies[profile.id] = company;
    }
    setProfileNameById(names);
    setProfileCompanyById(companies);

    const closedMap: Record<string, { closedByName: string; closedAt: string }> = {};
    for (const event of closerEvents) {
      if (!closedMap[event.ticket_id]) {
        closedMap[event.ticket_id] = {
          closedByName: names[event.user_id] || "N/D",
          closedAt: event.created_at,
        };
      }
    }
    setClosedInfoByTicketId(closedMap);
  }

  async function markAsRead(notificationId: string, ticketId: string) {
    await supabase
      .from("notifications")
      .update({ read: true })
      .eq("id", notificationId);
  
    window.location.href = `/ticket/${ticketId}`;
  }

  async function createTicket() {
    if (!user) return;

    if (!category.trim()) {
      alert("Seleziona una categoria per aprire il ticket");
      return;
    }

    const validationError = validateCategoryTicketForm(categories, {
      category,
      orderReference,
      shippingInfo,
      deliveryInfo,
      documentsNote,
    });
    if (validationError) {
      alert(validationError);
      return;
    }

    if (!title.trim()) {
      alert("Inserisci il titolo del ticket");
      return;
    }
    if (!description.trim()) {
      alert("Inserisci la descrizione del ticket");
      return;
    }

    const nowIso = new Date().toISOString();
    const slaSnapshot = await getSlaSnapshotForNewTicket(
      nowIso,
      category,
      priority
    );

    const trimmedOrderReference = orderReference.trim();
    const trimmedShippingInfo = shippingInfo.trim();
    const trimmedDeliveryInfo = deliveryInfo.trim();
    const trimmedDocumentsNote = documentsNote.trim();

    const { data, error } = await supabase
      .from("tickets")
      .insert([
        {
          title,
          description,
          category,
          priority,
          order_reference: trimmedOrderReference || null,
          shipping_info: trimmedShippingInfo || null,
          delivery_info: trimmedDeliveryInfo || null,
          documents_note: trimmedDocumentsNote || null,
          created_by: user.id,
          requester_id: user.id,
          sla_policy_id: slaSnapshot?.sla_policy_id ?? null,
          sla_hours: slaSnapshot?.sla_hours ?? null,
          sla_due_at: slaSnapshot?.sla_due_at ?? null,
          sla_status: slaSnapshot?.sla_status ?? "on_track",
        },
      ])
      .select("id, created_at, requester_id, sla_due_at")
      .single();

    if (error) {
      alert(error.message);
    } else {
      if (data?.id && data?.requester_id && data?.created_at) {
        await sendAutoReplyIfNeeded(
          data.id,
          data.requester_id,
          data.created_at,
          slaSnapshot?.auto_reply_template_id ?? null
        );
        if (role === "user") {
          await queueTicketUserEmailNotify(data.id, "open");
        }
      }
      resetCreateTicketForm();
      loadTickets(user);
    }
  }

  async function queueTicketUserEmailNotify(ticketId: string, type: "open" | "close") {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) return;

    try {
      await fetch(`/api/ticket/${ticketId}/user-email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ type }),
      });
    } catch (error) {
      console.error(error);
    }
  }

  async function addTicketEvent(ticketId: string, type: string, description: string) {
    if (!user) return;

    await supabase.from("ticket_events").insert([
      {
        ticket_id: ticketId,
        user_id: user.id,
        type,
        description,
      },
    ]);
  }

  async function closeTicket(id: string) {
    const ticketToClose = tickets.find((ticket) => ticket.id === id);
    const dueAtMs = new Date(ticketToClose?.sla_due_at ?? "").getTime();
    const closeStatus =
      !Number.isNaN(dueAtMs) && Date.now() > dueAtMs ? "breached" : "met";

    const { error } = await supabase
      .from("tickets")
      .update({ status: "closed", sla_status: closeStatus })
      .eq("id", id);

    if (error) alert(error.message);
    else if (user) {
      await addTicketEvent(id, "closed", "Ticket chiuso");
      await queueTicketUserEmailNotify(id, "close");
      loadTickets(user);
    }
  }

  async function reopenTicket(id: string) {
    const { error } = await supabase
      .from("tickets")
      .update({ status: "open", sla_status: "on_track" })
      .eq("id", id);
  
    if (error) {
      alert(error.message);
    } else if (user) {
      await addTicketEvent(id, "reopened", "Ticket riaperto");
      loadTickets(user);
    }
  }

  async function startTicket(id: string) {
    if (!user) return;
  
    // 1. metti eventuali ticket già in_progress in waiting
    await supabase
      .from("tickets")
      .update({ status: "waiting" })
      .eq("assigned_to", user.id)
      .eq("status", "in_progress");
  
    // 2. prendi in carico il nuovo ticket
    const updateData =
      role === "team_leader"
        ? { status: "in_progress", assigned_to: user.id }
        : { status: "in_progress" };
  
    const { error } = await supabase
      .from("tickets")
      .update(updateData)
      .eq("id", id);
  
    if (error) {
      alert(error.message);
    } else {
      await addTicketEvent(id, "in_progress", "Ticket preso in carico");
      loadTickets(user);
    }
  }

  async function pauseTicket(id: string) {
    const { error } = await supabase
      .from("tickets")
      .update({ status: "waiting" })
      .eq("id", id);
  
    if (error) {
      alert(error.message);
    } else if (user) {
      await addTicketEvent(id, "waiting", "Ticket messo in attesa");
      loadTickets(user);
    }
  }

  async function assignTicket(ticketId: string, assigneeId: string) {
    const { error } = await supabase
      .from("tickets")
      .update({
        assigned_to: assigneeId || null,
        status: assigneeId ? "assigned" : "open",
      })
      .eq("id", ticketId);

    if (error) alert(error.message);
    else if (user) {
      const assignee = assignableUsers.find((person) => person.id === assigneeId);
      const description = assignee
        ? `Ticket assegnato a ${getProfileDisplayName(assignee)}`
        : "Assegnazione rimossa";

      await addTicketEvent(ticketId, "assigned", description);
      loadTickets(user);
    }
  }

  function toDateOrNull(value: string) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function hoursBetween(start: Date, end: Date) {
    return (end.getTime() - start.getTime()) / 3600000;
  }

  function formatHours(hours: number | null) {
    if (hours === null || Number.isNaN(hours)) return "-";
    return `${hours.toFixed(1)}h`;
  }

  function getSlaRiskLabel(breachRate: number) {
    if (breachRate >= 0.3) return "Alto";
    if (breachRate >= 0.15) return "Medio";
    return "Basso";
  }

  function getSlaRiskClass(riskLabel: string) {
    if (riskLabel === "Alto") return "bg-red-100 text-red-700";
    if (riskLabel === "Medio") return "bg-yellow-100 text-yellow-700";
    return "bg-green-100 text-green-700";
  }

  function getUrgentRiskClass(progress: number) {
    if (progress >= 1) return "bg-red-100 text-red-700";
    if (progress >= 0.8) return "bg-yellow-100 text-yellow-700";
    return "bg-green-100 text-green-700";
  }

  function getUrgentRiskLabel(progress: number) {
    if (progress >= 1) return "Fuori SLA";
    if (progress >= 0.8) return "A rischio";
    return "Sotto controllo";
  }

  function getEuropeRomeParts(date: Date) {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Rome",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(date);
    const weekday = parts.find((part) => part.type === "weekday")?.value?.toLowerCase() ?? "";
    const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
    const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
    const second = Number(parts.find((part) => part.type === "second")?.value ?? "0");
    const hh = String(hour).padStart(2, "0");
    const mm = String(minute).padStart(2, "0");
    const ss = String(second).padStart(2, "0");
    return { weekday, hour, timeString: `${hh}:${mm}:${ss}` };
  }

  function shouldSendAutoReplyForDate(date: Date) {
    const { weekday, hour } = getEuropeRomeParts(date);
    const isWeekendWindow =
      weekday === "sat" ||
      weekday === "sun" ||
      (weekday === "fri" && hour >= 18) ||
      (weekday === "mon" && hour < 9);

    const isWeekdayNightWindow =
      ["mon", "tue", "wed", "thu", "fri"].includes(weekday) &&
      (hour < 9 || hour >= 18);

    return isWeekendWindow || isWeekdayNightWindow;
  }

  function parseTimeToSeconds(timeValue: string) {
    const chunks = (timeValue || "00:00:00").split(":").map((chunk) => Number(chunk));
    const hh = chunks[0] ?? 0;
    const mm = chunks[1] ?? 0;
    const ss = chunks[2] ?? 0;
    return hh * 3600 + mm * 60 + ss;
  }

  function matchesSlaWindow(currentTime: string, startTime: string, endTime: string) {
    const nowSec = parseTimeToSeconds(currentTime);
    const startSec = parseTimeToSeconds(startTime);
    const endSec = parseTimeToSeconds(endTime);

    if (startSec <= endSec) {
      return nowSec >= startSec && nowSec <= endSec;
    }
    return nowSec >= startSec || nowSec <= endSec;
  }

  async function getSlaSnapshotForNewTicket(
    createdAtIso: string,
    ticketCategory: string,
    ticketPriority: string
  ) {
    const createdDate = new Date(createdAtIso);
    if (Number.isNaN(createdDate.getTime())) return null;

    const weekdayMap: Record<string, number> = {
      mon: 1,
      tue: 2,
      wed: 3,
      thu: 4,
      fri: 5,
      sat: 6,
      sun: 7,
    };
    const { weekday, timeString } = getEuropeRomeParts(createdDate);
    const currentWeekday = weekdayMap[weekday] ?? null;
    if (!currentWeekday) return null;

    const { data: policies, error } = await supabase
      .from("sla_policies")
      .select(
        "id, priority, weekdays, start_time, end_time, sla_hours, category, ticket_priority, auto_reply_template_id"
      )
      .eq("is_active", true)
      .order("priority", { ascending: true });

    if (error || !policies || policies.length === 0) return null;

    const matchingPolicy = policies.find((policy: any) => {
      const weekdays: number[] = policy.weekdays ?? [];
      if (!weekdays.includes(currentWeekday)) return false;
      if (!matchesSlaWindow(timeString, policy.start_time, policy.end_time)) return false;

      const policyCategory = String(policy.category ?? "").trim();
      if (policyCategory && policyCategory !== ticketCategory) return false;

      const policyTicketPriority = String(policy.ticket_priority ?? "").trim();
      if (policyTicketPriority && policyTicketPriority !== ticketPriority) return false;

      return true;
    });

    if (!matchingPolicy) return null;

    const slaHoursValue = Number(matchingPolicy.sla_hours);
    if (Number.isNaN(slaHoursValue) || slaHoursValue <= 0) return null;

    const dueDate = new Date(createdDate.getTime() + slaHoursValue * 3600000);
    return {
      sla_policy_id: matchingPolicy.id,
      sla_hours: slaHoursValue,
      sla_due_at: dueDate.toISOString(),
      sla_status: "on_track",
      auto_reply_template_id: matchingPolicy.auto_reply_template_id ?? null,
    };
  }

  async function loadAutoReplyTemplates() {
    setAutoReplyTemplateLoading(true);
    const { data, error } = await supabase
      .from("ticket_auto_reply_templates")
      .select("id, title, template_body, is_enabled, updated_at, purpose")
      .order("id", { ascending: true });

    if (!error) {
      const templates = data ?? [];
      setAutoReplyTemplates(templates);

      if (templates.length > 0) {
        const firstTemplate = templates[0];
        setSelectedTemplateId(firstTemplate.id);
        setTemplateEditorTitle(firstTemplate.title ?? "");
        setTemplateEditorBody(firstTemplate.template_body ?? "");
        setTemplateEditorEnabled(Boolean(firstTemplate.is_enabled));
        setTemplateEditorPurpose(firstTemplate.purpose ?? "compose");
      } else {
        setSelectedTemplateId(1);
        setTemplateEditorTitle("");
        setTemplateEditorBody("");
        setTemplateEditorEnabled(false);
      }
    }

    setAutoReplyTemplateLoading(false);
  }

  function normalizeTimeValue(timeValue: string) {
    const value = (timeValue || "").trim();
    if (!value) return "00:00:00";
    if (/^\d{2}:\d{2}$/.test(value)) return `${value}:00`;
    return value;
  }

  function parseWeekdaysInput(value: string) {
    return Array.from(
      new Set(
        value
          .split(",")
          .map((part) => Number(part.trim()))
          .filter((day) => Number.isInteger(day) && day >= 1 && day <= 7)
      )
    ).sort((a, b) => a - b);
  }

  async function loadSlaPolicies() {
    setSlaPoliciesLoading(true);
    const { data, error } = await supabase
      .from("sla_policies")
      .select("*")
      .order("priority", { ascending: true });

    if (!error) {
      const policies = data ?? [];
      setSlaPolicies(policies);
      if (policies.length > 0) {
        selectSlaPolicyForEditing(policies[0].id, policies);
      } else {
        setSelectedSlaPolicyId(1);
        setSlaEditorName("");
        setSlaEditorPriority("100");
        setSlaEditorWeekdays("1,2,3,4,5");
        setSlaEditorStartTime("09:00:00");
        setSlaEditorEndTime("18:00:00");
        setSlaEditorHours("8");
        setSlaEditorCategory("");
        setSlaEditorTicketPriority("");
        setSlaEditorTemplateId("");
        setSlaEditorEnabled(true);
      }
    }
    setSlaPoliciesLoading(false);
  }

  function selectSlaPolicyForEditing(policyId: number, source?: any[]) {
    const list = source ?? slaPolicies;
    const policy = list.find((item) => item.id === policyId);
    if (!policy) return;

    setSelectedSlaPolicyId(policy.id);
    setSlaEditorName(policy.name ?? "");
    setSlaEditorPriority(String(policy.priority ?? 100));
    setSlaEditorWeekdays((policy.weekdays ?? []).join(","));
    setSlaEditorStartTime(normalizeTimeValue(policy.start_time));
    setSlaEditorEndTime(normalizeTimeValue(policy.end_time));
    setSlaEditorHours(String(policy.sla_hours ?? 8));
    setSlaEditorCategory(policy.category ?? "");
    setSlaEditorTicketPriority(policy.ticket_priority ?? "");
    setSlaEditorTemplateId(
      policy.auto_reply_template_id ? String(policy.auto_reply_template_id) : ""
    );
    setSlaEditorEnabled(Boolean(policy.is_active));
  }

  function createNewSlaPolicyDraft() {
    const maxId = slaPolicies.reduce(
      (acc, policy) => (policy.id > acc ? policy.id : acc),
      0
    );
    setSelectedSlaPolicyId(maxId + 1);
    setSlaEditorName("");
    setSlaEditorPriority("100");
    setSlaEditorWeekdays("1,2,3,4,5");
    setSlaEditorStartTime("09:00:00");
    setSlaEditorEndTime("18:00:00");
    setSlaEditorHours("8");
    setSlaEditorCategory("");
    setSlaEditorTicketPriority("");
    setSlaEditorTemplateId("");
    setSlaEditorEnabled(true);
  }

  async function saveSlaPolicy() {
    if (role !== "team_leader") return;
    let policyId = selectedSlaPolicyId;
    if (!policyId) {
      const maxId = slaPolicies.reduce(
        (acc, policy) => (policy.id > acc ? policy.id : acc),
        0
      );
      policyId = maxId + 1;
      setSelectedSlaPolicyId(policyId);
    }

    const weekdays = parseWeekdaysInput(slaEditorWeekdays);
    if (weekdays.length === 0) {
      alert("Inserisci almeno un giorno valido (1-7)");
      return;
    }

    const priorityValue = Number(slaEditorPriority);
    const hoursValue = Number(slaEditorHours);
    if (!Number.isInteger(priorityValue) || !Number.isInteger(hoursValue) || hoursValue <= 0) {
      alert("Controlla priorita e ore SLA");
      return;
    }

    setSlaPoliciesSaving(true);
    const { error } = await supabase.from("sla_policies").upsert(
      {
        id: policyId,
        name: slaEditorName.trim() || `Policy #${policyId}`,
        priority: priorityValue,
        weekdays,
        start_time: normalizeTimeValue(slaEditorStartTime),
        end_time: normalizeTimeValue(slaEditorEndTime),
        sla_hours: hoursValue,
        category: slaEditorCategory.trim() || null,
        ticket_priority: slaEditorTicketPriority.trim() || null,
        auto_reply_template_id: slaEditorTemplateId ? Number(slaEditorTemplateId) : null,
        is_active: slaEditorEnabled,
        updated_by: user?.id ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    );
    setSlaPoliciesSaving(false);

    if (error) {
      alert(error.message);
      return;
    }
    await loadSlaPolicies();
    alert("Policy SLA salvata");
  }

  function selectTemplateForEditing(templateId: number) {
    const template = autoReplyTemplates.find((item) => item.id === templateId);
    if (!template) return;

    setSelectedTemplateId(template.id);
    setTemplateEditorTitle(template.title ?? "");
    setTemplateEditorBody(template.template_body ?? "");
    setTemplateEditorEnabled(Boolean(template.is_enabled));
    setTemplateEditorPurpose(template.purpose ?? "compose");
  }

  function createNewTemplateDraft() {
    const maxId = autoReplyTemplates.reduce(
      (acc, item) => (item.id > acc ? item.id : acc),
      0
    );
    setSelectedTemplateId(maxId + 1);
    setTemplateEditorTitle("");
    setTemplateEditorBody("");
    setTemplateEditorEnabled(false);
    setTemplateEditorPurpose("compose");
  }

  async function saveAutoReplyTemplate() {
    if (role !== "team_leader") return;

    let templateId = selectedTemplateId;
    if (!templateId) {
      const maxId = autoReplyTemplates.reduce(
        (acc, item) => (item.id > acc ? item.id : acc),
        0
      );
      templateId = maxId + 1;
      setSelectedTemplateId(templateId);
    }

    setAutoReplyTemplateSaving(true);
    const { error } = await supabase
      .from("ticket_auto_reply_templates")
      .upsert(
        {
          id: templateId,
          title: templateEditorTitle.trim() || `Template #${templateId}`,
          template_body: templateEditorBody.trim(),
          is_enabled: templateEditorEnabled,
          purpose: templateEditorPurpose,
          updated_by: user?.id ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );

    setAutoReplyTemplateSaving(false);
    if (error) {
      alert(error.message);
      return;
    }
    await loadAutoReplyTemplates();
    alert("Template salvato");
  }

  async function sendAutoReplyIfNeeded(
    ticketId: string,
    requesterId: string,
    createdAt: string,
    policyTemplateId?: number | null
  ) {
    const createdDate = new Date(createdAt);
    if (Number.isNaN(createdDate.getTime())) return;
    if (!shouldSendAutoReplyForDate(createdDate)) return;

    let templateData: any = null;
    let templateError: any = null;

    if (policyTemplateId === null) return;

    if (policyTemplateId) {
      const selectedTemplate = await supabase
        .from("ticket_auto_reply_templates")
        .select("id, title, template_body, is_enabled, updated_at")
        .eq("id", policyTemplateId)
        .eq("is_enabled", true)
        .maybeSingle();
      templateData = selectedTemplate.data;
      templateError = selectedTemplate.error;
    }

    if (!templateData && !templateError) {
      const fallbackTemplate = await supabase
        .from("ticket_auto_reply_templates")
        .select("id, title, template_body, is_enabled, updated_at")
        .eq("is_enabled", true)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      templateData = fallbackTemplate.data;
      templateError = fallbackTemplate.error;
    }

    if (templateError || !templateData) return;

    const message = String(templateData.template_body ?? "").trim();
    if (!message) return;

    await supabase.from("notifications").insert([
      {
        user_id: requesterId,
        ticket_id: ticketId,
        type: "info",
        message,
      },
    ]);

    if (user?.id) {
      await supabase.from("ticket_events").insert([
        {
          ticket_id: ticketId,
          user_id: user.id,
          type: "auto_reply",
          description: "Inviata risposta automatica fuori orario",
        },
      ]);
    }
  }

  async function loadOperatorPerformance() {
    if (role !== "team_leader") return;

    const start = toDateOrNull(`${kpiStartDate}T00:00:00`);
    const end = toDateOrNull(`${kpiEndDate}T23:59:59`);
    const slaThreshold = Number(slaHours);

    if (!start || !end || start > end) {
      setOperatorPerformance([]);
      return;
    }

    setKpiLoading(true);

    const ticketIds = tickets.map((ticket) => ticket.id);
    let events: any[] = [];

    if (ticketIds.length > 0) {
      const { data: eventsData, error: eventsError } = await supabase
        .from("ticket_events")
        .select("ticket_id, type, created_at")
        .in("ticket_id", ticketIds);

      if (eventsError) {
        alert(eventsError.message);
      } else {
        events = eventsData ?? [];
      }
    }

    const eventsByTicketId = new Map<string, any[]>();
    for (const event of events) {
      const list = eventsByTicketId.get(event.ticket_id) ?? [];
      list.push(event);
      eventsByTicketId.set(event.ticket_id, list);
    }

    const assigneesForKpi = assignableUsers.filter(
      (person) => person.role === "operator" || person.role === "team_leader"
    );
    const perOperator = new Map(
      assigneesForKpi.map((operator) => [
        operator.id,
        {
          operatorId: operator.id,
          operatorName: getProfileDisplayName(operator),
          closedCount: 0,
          inProgressCount: 0,
          firstTakeSamples: [] as number[],
          resolutionSamples: [] as number[],
          slaBreaches: 0,
        },
      ])
    );

    for (const ticket of tickets) {
      const assigneeId = ticket.assigned_to;
      if (!assigneeId || !perOperator.has(assigneeId)) continue;

      const bucket = perOperator.get(assigneeId);
      if (!bucket) continue;

      if (ticket.status === "in_progress") {
        bucket.inProgressCount += 1;
      }

      const createdAt = toDateOrNull(ticket.created_at);
      if (!createdAt) continue;

      const ticketEvents = (eventsByTicketId.get(ticket.id) ?? [])
        .map((event) => ({ ...event, parsedAt: toDateOrNull(event.created_at) }))
        .filter((event) => event.parsedAt !== null);

      const inProgressEvents = ticketEvents
        .filter((event) => event.type === "in_progress")
        .sort((a, b) => a.parsedAt.getTime() - b.parsedAt.getTime());
      const firstInProgress = inProgressEvents[0]?.parsedAt ?? null;

      if (
        firstInProgress &&
        firstInProgress >= start &&
        firstInProgress <= end
      ) {
        const firstTakeHours = hoursBetween(createdAt, firstInProgress);
        if (firstTakeHours >= 0) {
          bucket.firstTakeSamples.push(firstTakeHours);
        }
      }

      const closedEvents = ticketEvents
        .filter((event) => event.type === "closed")
        .sort((a, b) => b.parsedAt.getTime() - a.parsedAt.getTime());

      const closedAt = closedEvents[0]?.parsedAt ?? toDateOrNull(ticket.closed_at);
      if (!closedAt) continue;
      if (closedAt < start || closedAt > end) continue;

      bucket.closedCount += 1;

      const resolutionHours = hoursBetween(createdAt, closedAt);
      if (resolutionHours >= 0) {
        bucket.resolutionSamples.push(resolutionHours);
        const ticketSlaHours =
          Number(ticket.sla_hours) > 0 ? Number(ticket.sla_hours) : slaThreshold;
        if (ticketSlaHours > 0 && resolutionHours > ticketSlaHours) {
          bucket.slaBreaches += 1;
        }
      }
    }

    const performanceRows = Array.from(perOperator.values()).map((item) => {
      const avgResolution =
        item.resolutionSamples.length > 0
          ? item.resolutionSamples.reduce((acc, value) => acc + value, 0) /
            item.resolutionSamples.length
          : null;

      const avgFirstTake =
        item.firstTakeSamples.length > 0
          ? item.firstTakeSamples.reduce((acc, value) => acc + value, 0) /
            item.firstTakeSamples.length
          : null;

      return {
        ...item,
        avgResolution,
        avgFirstTake,
        breachRate:
          item.closedCount > 0 ? item.slaBreaches / item.closedCount : 0,
      };
    });

    setOperatorPerformance(
      performanceRows.sort((a, b) => b.closedCount - a.closedCount)
    );
    setKpiLoading(false);
  }

  const myAssignedTickets = tickets.filter(
    (ticket) =>
      ticket.assigned_to === user?.id &&
      (ticket.status === "assigned" || ticket.status === "open")
  );
  
  const myInProgressTickets = tickets.filter(
    (ticket) => ticket.assigned_to === user?.id && ticket.status === "in_progress"
  );
  
  const myRequesterOpenTickets = tickets.filter(
    (ticket) => ticket.requester_id === user?.id && ticket.status !== "closed"
  );
  
  const myWaitingTickets = tickets.filter(
    (ticket) => ticket.assigned_to === user?.id && ticket.status === "waiting"
  );

  const filteredTickets = tickets.filter((t) => {
    const matchCategory =
      filterCategory === "all" || t.category === filterCategory;

    const matchPriority =
      filterPriority === "all" || t.priority === filterPriority;

    const matchCaseType =
      filterCaseType === "all"
        ? true
        : filterCaseType === "unclassified"
        ? !t.case_type
        : t.case_type === filterCaseType;

    const matchAssigned =
      filterAssignedTo === "all" ||
      (filterAssignedTo === "unassigned" && !t.assigned_to) ||
      t.assigned_to === filterAssignedTo;

    const openerId = t.requester_id || t.created_by;
    const matchOpenedBy =
      filterOpenedBy === "all" || openerId === filterOpenedBy;

    const openerCompany = openerId ? profileCompanyById[openerId] ?? "" : "";
    const matchCompany =
      filterCompany === "all" ||
      (filterCompany === "none" && !openerCompany) ||
      openerCompany === filterCompany;

    const preciseLookup =
      filterTicketNumber.trim() !== "" || filterOrderReference.trim() !== "";
    const matchSearch =
      preciseLookup || ticketMatchesSearchQuery(t, filterSearchQuery);
    const matchTicketNumber = ticketMatchesTicketNumberQuery(t, filterTicketNumber);
    const matchOrder = ticketMatchesOrderQuery(t, filterOrderReference);

    return (
      matchCategory &&
      matchPriority &&
      matchCaseType &&
      matchAssigned &&
      matchOpenedBy &&
      matchCompany &&
      matchSearch &&
      matchTicketNumber &&
      matchOrder
    );
  });

  const assigneeFilterOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const person of assignableUsers) {
      byId.set(person.id, getProfileDisplayName(person));
    }
    for (const ticket of tickets) {
      if (ticket.assigned_to && !byId.has(ticket.assigned_to)) {
        byId.set(
          ticket.assigned_to,
          profileNameById[ticket.assigned_to] || "Utente"
        );
      }
    }
    return Array.from(byId.entries())
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "it"));
  }, [assignableUsers, tickets, profileNameById]);

  const openerFilterOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const ticket of tickets) {
      const id = ticket.requester_id || ticket.created_by;
      if (id && !byId.has(id)) {
        byId.set(id, profileNameById[id] || "Utente");
      }
    }
    return Array.from(byId.entries())
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "it"));
  }, [tickets, profileNameById]);

  const companyFilterOptions = useMemo(() => {
    const companies = new Set<string>();
    for (const ticket of tickets) {
      const id = ticket.requester_id || ticket.created_by;
      const company = id ? profileCompanyById[id] : "";
      if (company) companies.add(company);
    }
    return Array.from(companies).sort((a, b) => a.localeCompare(b, "it"));
  }, [tickets, profileCompanyById]);

  const activeFilterCount = [
    filterCategory !== "all",
    filterPriority !== "all",
    filterCaseType !== "all",
    filterAssignedTo !== "all",
    filterOpenedBy !== "all",
    filterCompany !== "all",
    filterSearchQuery.trim() !== "",
    filterTicketNumber.trim() !== "",
    filterOrderReference.trim() !== "",
  ].filter(Boolean).length;

  function resetTicketFilters() {
    setFilterCategory("all");
    setFilterPriority("all");
    setFilterCaseType("all");
    setFilterAssignedTo("all");
    setFilterOpenedBy("all");
    setFilterCompany("all");
    setFilterSearchQuery("");
    setFilterTicketNumber("");
    setFilterOrderReference("");
  }
  
  const assignedTickets = sortTicketsOldestFirst(
    filteredTickets.filter(
      (t) => t.status === "assigned" || (t.status === "open" && Boolean(t.assigned_to))
    )
  );

  const inProgressTickets = sortTicketsOldestFirst(
    filteredTickets.filter((t) => t.status === "in_progress")
  );

  const waitingTickets = sortTicketsOldestFirst(
    filteredTickets.filter((t) => t.status === "waiting")
  );

  const unassignedTickets = sortTicketsOldestFirst(
    filteredTickets.filter((t) => !t.assigned_to && t.status !== "closed")
  );

  const closedTickets = sortTicketsOldestFirst(
    filteredTickets.filter((t) => t.status === "closed")
  );

  const nowMs = Date.now();
  const globalSlaHours = Number(slaHours);
  const atRiskTicketsCount = filteredTickets.filter((ticket) => {
    if (ticket.status === "closed") return false;
    const dueAtMs = new Date(ticket.sla_due_at ?? "").getTime();
    if (!Number.isNaN(dueAtMs)) return nowMs >= dueAtMs;

    const createdAtMs = new Date(ticket.created_at ?? "").getTime();
    const fallbackSla = Number(ticket.sla_hours) > 0 ? Number(ticket.sla_hours) : globalSlaHours;
    if (Number.isNaN(createdAtMs) || Number.isNaN(fallbackSla) || fallbackSla <= 0) return false;
    return (nowMs - createdAtMs) / 3600000 >= fallbackSla;
  }).length;

  const avgResolutionTeam =
    operatorPerformance.length > 0
      ? operatorPerformance
          .filter((row) => row.avgResolution !== null)
          .reduce((acc, row) => acc + row.avgResolution, 0) /
        Math.max(
          operatorPerformance.filter((row) => row.avgResolution !== null).length,
          1
        )
      : null;

  const highRiskOperators = operatorPerformance.filter(
    (row) => getSlaRiskLabel(row.breachRate ?? 0) === "Alto"
  ).length;
  const urgentTickets = filteredTickets
    .filter((ticket) => ticket.status !== "closed")
    .map((ticket) => {
      const createdAtMs = new Date(ticket.created_at ?? "").getTime();
      const ageHours = Number.isNaN(createdAtMs) ? 0 : (nowMs - createdAtMs) / 3600000;
      const dueAtMs = new Date(ticket.sla_due_at ?? "").getTime();
      const ticketSlaHours =
        Number(ticket.sla_hours) > 0 ? Number(ticket.sla_hours) : globalSlaHours;
      const slaProgress =
        !Number.isNaN(dueAtMs) && !Number.isNaN(createdAtMs) && dueAtMs > createdAtMs
          ? (nowMs - createdAtMs) / (dueAtMs - createdAtMs)
          : Number.isNaN(ticketSlaHours) || ticketSlaHours <= 0
          ? 0
          : ageHours / ticketSlaHours;
      const etaHours =
        !Number.isNaN(dueAtMs) ? (dueAtMs - nowMs) / 3600000 : ticketSlaHours - ageHours;

      return {
        ...ticket,
        ageHours,
        slaProgress,
        etaHours,
      };
    })
    .sort((a, b) => {
      const slaRankA = a.slaProgress >= 1 ? 2 : a.slaProgress >= 0.8 ? 1 : 0;
      const slaRankB = b.slaProgress >= 1 ? 2 : b.slaProgress >= 0.8 ? 1 : 0;
      if (slaRankA !== slaRankB) return slaRankB - slaRankA;

      const priorityWeight: Record<string, number> = {
        urgent: 4,
        high: 3,
        medium: 2,
        low: 1,
      };
      const priorityA = priorityWeight[a.priority ?? "low"] ?? 0;
      const priorityB = priorityWeight[b.priority ?? "low"] ?? 0;
      if (priorityA !== priorityB) return priorityB - priorityA;

      return b.slaProgress - a.slaProgress;
    })
    .slice(0, 5);
  const urgentTicketsToShow = showOnlyCriticalUrgent
    ? urgentTickets.filter((ticket) => ticket.slaProgress >= 0.8)
    : urgentTickets;

  function toggleSection(sectionKey: string) {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionKey]: !prev[sectionKey],
    }));
  }

  function getOpenedByName(ticket: any) {
    return (
      profileNameById[ticket.requester_id] ||
      profileNameById[ticket.created_by] ||
      "N/D"
    );
  }

  function getRequesterCompany(ticket: any) {
    return (
      profileCompanyById[ticket.requester_id] ||
      profileCompanyById[ticket.created_by] ||
      null
    );
  }

  const assigneeNameById = new Map(
    assignableUsers.map((person) => [person.id, getProfileDisplayName(person)])
  );

  if (authLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-100">
        <p className="text-sm text-gray-600">Caricamento sessione...</p>
      </main>
    );
  }

  if (user) {
    return (
      <main className="min-h-screen bg-gray-100 p-8">
        <div className="mx-auto max-w-3xl rounded-xl bg-white p-6 shadow">
        <div className="sticky top-0 z-20 mb-6 rounded border bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-3">
                <Image
                  src="/logo-yocabe.png"
                  alt="Yocabè"
                  width={120}
                  height={32}
                  className="h-8 w-auto"
                />
                <h1 className="text-xl font-bold text-[#1a2e2b]">Dashboard Ticketing</h1>
              </div>
              <p className="text-black">Benvenuto {getProfileDisplayName(currentProfile)}</p>
              {currentProfile?.company_name ? (
                <p className="text-sm text-gray-600">{currentProfile.company_name}</p>
              ) : null}
            </div>

            <div className="mb-6 flex items-center justify-between">
            <div />

            <div className="relative" ref={notificationRef}>
              <button
                onClick={() => setShowNotifications(!showNotifications)}
                className="rounded border bg-white px-4 py-2 text-black shadow-sm"
              >
                🔔 {notifications.length}
              </button>

              {showNotifications && (
                <div className="absolute right-0 z-10 mt-2 w-80 rounded border bg-white p-3 shadow">
                  <h2 className="mb-2 font-bold text-black">Notifiche</h2>

                  {notifications.length === 0 && (
                    <p className="text-sm text-gray-500">Nessuna notifica</p>
                  )}

                  {notifications.map((notification) => (
                    <div
                      key={notification.id}
                      className="mb-2 cursor-pointer rounded bg-gray-50 p-3 text-sm text-black hover:bg-gray-100"
                      onClick={() => markAsRead(notification.id, notification.ticket_id)}
                    >
                      <p>{notification.message}</p>
                      <p className="text-xs text-gray-500">
                        {new Date(notification.created_at).toLocaleString("it-IT")}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          </div>
        </div>

          

          <div className="mb-6">
            <button
              onClick={() => setShowCreateForm(!showCreateForm)}
              className="rounded bg-black px-4 py-2 text-white"
            >
              {showCreateForm ? "Chiudi form" : "+ Nuovo ticket"}
            </button>
            {role === "team_leader" && (
              <Link
                href="/settings"
                className="ml-3 inline-block rounded border border-[#1a2e2b] bg-[#1a2e2b] px-4 py-2 text-white"
              >
                Impostazioni
              </Link>
            )}
            {role === "team_leader" && (
              <button
                onClick={() => setShowOperatorPerformance(!showOperatorPerformance)}
                className="ml-3 rounded border border-black bg-white px-4 py-2 text-black"
              >
                {showOperatorPerformance ? "Nascondi performance" : "Performance"}
              </button>
            )}
            {role === "team_leader" && (
              <button
                onClick={() => setShowTemplateManager(!showTemplateManager)}
                className="ml-3 rounded border border-black bg-white px-4 py-2 text-black"
              >
                {showTemplateManager ? "Chiudi template" : "Gestione template"}
              </button>
            )}
            {role === "team_leader" && (
              <button
                onClick={() => setShowSlaManager(!showSlaManager)}
                className="ml-3 rounded border border-black bg-white px-4 py-2 text-black"
              >
                {showSlaManager ? "Nascondi SLA" : "SLA"}
              </button>
            )}
            <button
              onClick={() => setShowFilters(!showFilters)}
              className="ml-3 rounded border border-black bg-white px-4 py-2 text-black"
            >
              {showFilters ? "Chiudi filtri" : "Filtri"}
              {activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
            </button>
          </div>

          {showFilters && (
            <div className="mb-6 rounded border bg-gray-50 p-4">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-bold text-black">Filtri ticket</h2>
                {activeFilterCount > 0 && (
                  <button
                    onClick={resetTicketFilters}
                    className="rounded border border-gray-400 px-3 py-1 text-sm text-black"
                  >
                    Azzera filtri
                  </button>
                )}
              </div>

              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                <label className="block text-sm text-black md:col-span-2 lg:col-span-3">
                  <span className="mb-1 block font-semibold">Ricerca libera</span>
                  <input
                    className="w-full rounded border p-2 text-black"
                    placeholder="Cerca in titolo, descrizione, ordine, spedizione, documenti..."
                    value={filterSearchQuery}
                    onChange={(e) => setFilterSearchQuery(e.target.value)}
                  />
                </label>

                <label className="block text-sm text-black">
                  <span className="mb-1 block font-semibold">Numero ticket</span>
                  <input
                    className="w-full rounded border p-2 text-black"
                    placeholder="1448"
                    value={filterTicketNumber}
                    onChange={(e) => setFilterTicketNumber(e.target.value)}
                  />
                </label>

                <label className="block text-sm text-black">
                  <span className="mb-1 block font-semibold">Numero ordine</span>
                  <input
                    className="w-full rounded border p-2 text-black"
                    placeholder="ayou-139-373784744"
                    value={filterOrderReference}
                    onChange={(e) => setFilterOrderReference(e.target.value)}
                  />
                </label>

                <label className="block text-sm text-black">
                  <span className="mb-1 block font-semibold">Categoria</span>
                  <select
                    className="w-full rounded border p-2 text-black"
                    value={filterCategory}
                    onChange={(e) => setFilterCategory(e.target.value)}
                  >
                    <option value="all">Tutte le categorie</option>
                    {activeCategories.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm text-black">
                  <span className="mb-1 block font-semibold">Priorità</span>
                  <select
                    className="w-full rounded border p-2 text-black"
                    value={filterPriority}
                    onChange={(e) => setFilterPriority(e.target.value)}
                  >
                    <option value="all">Tutte le priorità</option>
                    <option value="low">Bassa</option>
                    <option value="medium">Media</option>
                    <option value="high">Alta</option>
                    <option value="urgent">Urgente</option>
                  </select>
                </label>

                <label className="block text-sm text-black">
                  <span className="mb-1 block font-semibold">Casistica</span>
                  <select
                    className="w-full rounded border p-2 text-black"
                    value={filterCaseType}
                    onChange={(e) => setFilterCaseType(e.target.value)}
                  >
                    <option value="all">Tutte le casistiche</option>
                    <option value="unclassified">Non classificati</option>
                    {activeCaseTypes.map((option) => (
                      <option key={option.code} value={option.code}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm text-black">
                  <span className="mb-1 block font-semibold">Assegnato a</span>
                  <select
                    className="w-full rounded border p-2 text-black"
                    value={filterAssignedTo}
                    onChange={(e) => setFilterAssignedTo(e.target.value)}
                  >
                    <option value="all">Tutti</option>
                    <option value="unassigned">Non assegnati</option>
                    {assigneeFilterOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm text-black">
                  <span className="mb-1 block font-semibold">Aperto da</span>
                  <select
                    className="w-full rounded border p-2 text-black"
                    value={filterOpenedBy}
                    onChange={(e) => setFilterOpenedBy(e.target.value)}
                  >
                    <option value="all">Tutti</option>
                    {openerFilterOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm text-black">
                  <span className="mb-1 block font-semibold">Azienda</span>
                  <select
                    className="w-full rounded border p-2 text-black"
                    value={filterCompany}
                    onChange={(e) => setFilterCompany(e.target.value)}
                  >
                    <option value="all">Tutte le aziende</option>
                    <option value="none">Senza azienda</option>
                    {companyFilterOptions.map((company) => (
                      <option key={company} value={company}>
                        {company}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          )}

          {showCreateForm && (
            <div className="mb-6 rounded border p-4">
              <h2 className="mb-4 text-xl font-bold text-black">Crea ticket</h2>

              <label className="mb-1 block text-sm font-semibold text-black">
                Categoria *
              </label>
              <select
                className="mb-3 w-full rounded border p-2 text-black"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setOrderReference("");
                  setShippingInfo("");
                  setDeliveryInfo("");
                  setDocumentsNote("");
                }}
              >
                <option value="">Seleziona categoria...</option>
                {activeCategories.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.label}
                  </option>
                ))}
              </select>

              {!category && (
                <p className="mb-3 text-sm text-gray-600">
                  Scegli la categoria per vedere i campi richiesti.
                </p>
              )}

              {category && (
                <>
                  {selectedFormTemplate.requiresOrderReference && (
                    <>
                      <label className="mb-1 block text-sm font-semibold text-black">
                        Riferimento ordine *
                      </label>
                      <input
                        className="mb-3 w-full rounded border p-2 text-black"
                        placeholder="Es. 11003151416998"
                        value={orderReference}
                        onChange={(e) => setOrderReference(e.target.value)}
                        required
                      />
                    </>
                  )}

                  {selectedFormTemplate.requiresShippingInfo && (
                    <>
                      <label className="mb-1 block text-sm font-semibold text-black">
                        Informazioni spedizione *
                      </label>
                      <textarea
                        className="mb-3 w-full rounded border p-2 text-black"
                        placeholder="Corriere, tracking, data spedizione..."
                        value={shippingInfo}
                        onChange={(e) => setShippingInfo(e.target.value)}
                        required
                      />
                    </>
                  )}

                  {selectedFormTemplate.requiresDeliveryInfo && (
                    <>
                      <label className="mb-1 block text-sm font-semibold text-black">
                        Informazioni consegna *
                      </label>
                      <textarea
                        className="mb-3 w-full rounded border p-2 text-black"
                        placeholder="Indirizzo, finestra consegna, referente..."
                        value={deliveryInfo}
                        onChange={(e) => setDeliveryInfo(e.target.value)}
                        required
                      />
                    </>
                  )}

                  {selectedFormTemplate.requiresDocumentsNote && (
                    <>
                      <label className="mb-1 block text-sm font-semibold text-black">
                        Documenti / allegati *
                      </label>
                      <textarea
                        className="mb-3 w-full rounded border p-2 text-black"
                        placeholder="Descrivi i documenti utili (DDT, packing list...). Il caricamento file arriverà in un prossimo aggiornamento."
                        value={documentsNote}
                        onChange={(e) => setDocumentsNote(e.target.value)}
                        required
                      />
                    </>
                  )}

                  <input
                    className="mb-3 w-full rounded border p-2 text-black"
                    placeholder="Titolo ticket *"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                  />

                  <textarea
                    className="mb-3 w-full rounded border p-2 text-black"
                    placeholder="Descrizione *"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    required
                  />

                  <label className="mb-1 block text-sm font-semibold text-black">
                    Priorità
                  </label>
                  <select
                    className="mb-3 w-full rounded border p-2 text-black"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                  >
                    <option value="low">Bassa</option>
                    <option value="medium">Media</option>
                    <option value="high">Alta</option>
                    <option value="urgent">Urgente</option>
                  </select>

                  <button
                    onClick={createTicket}
                    className="rounded bg-black px-4 py-2 text-white"
                  >
                    Crea ticket
                  </button>
                </>
              )}
            </div>
          )}

          {selectedTicket && (
            <div className="mt-6 rounded border p-4 bg-gray-50">
              <h2 className="text-xl font-bold text-black mb-2">
                Dettaglio ticket
              </h2>

              <p className="font-bold text-black">{selectedTicket.title}</p>
              <p className="text-black mb-2">{parseTicketContent(selectedTicket).summary}</p>

              <p className="text-sm text-gray-600">
                Stato: {selectedTicket.status}
              </p>

              <div className="mt-4 flex flex-wrap gap-2">
                {selectedTicket.status === "assigned" && (
                  <button
                    onClick={() => startTicket(selectedTicket.id)}
                    className="rounded bg-blue-600 px-3 py-1 text-white"
                  >
                    Prendi in carico
                  </button>
                )}

                {selectedTicket.status === "in_progress" && (
                  <button
                    onClick={() => pauseTicket(selectedTicket.id)}
                    className="rounded bg-yellow-600 px-3 py-1 text-white"
                  >
                    Metti in attesa
                  </button>
                )}

                {selectedTicket.status === "waiting" && (
                  <button
                    onClick={() => startTicket(selectedTicket.id)}
                    className="rounded bg-blue-600 px-3 py-1 text-white"
                  >
                    Riprendi
                  </button>
                )}

                {selectedTicket.status !== "closed" && (
                  <button
                    onClick={() => closeTicket(selectedTicket.id)}
                    className="rounded bg-gray-800 px-3 py-1 text-white"
                  >
                    Chiudi ticket
                  </button>
                )}

                {selectedTicket.status === "closed" && (
                  <button
                    onClick={() => reopenTicket(selectedTicket.id)}
                    className="rounded bg-gray-600 px-3 py-1 text-white"
                  >
                    Riapri ticket
                  </button>
                )}
              </div>

              <button
                onClick={() => setSelectedTicket(null)}
                className="mt-3 rounded bg-gray-800 px-3 py-1 text-white"
              >
                Chiudi scheda
              </button>
            </div>
          )}

          {role === "team_leader" && showSlaManager && (
            <div className="mb-6 rounded border bg-gray-50 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-bold text-black">Gestione policy SLA</h2>
                <button
                  onClick={createNewSlaPolicyDraft}
                  className="rounded border border-black bg-white px-3 py-1 text-sm text-black"
                >
                  + Nuova policy
                </button>
              </div>
              <p className="mb-3 text-xs text-gray-600">
                Giorni: 1=Lun, 2=Mar, 3=Mer, 4=Gio, 5=Ven, 6=Sab, 7=Dom.
              </p>

              {slaPoliciesLoading ? (
                <p className="text-sm text-gray-600">Caricamento policy SLA...</p>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className="rounded border bg-white p-2">
                    <p className="mb-2 text-xs font-bold text-gray-700">Policy disponibili</p>
                    {slaPolicies.length === 0 && (
                      <p className="text-xs text-gray-500">Nessuna policy salvata.</p>
                    )}
                    <div className="space-y-1">
                      {slaPolicies.map((policy) => (
                        <button
                          key={policy.id}
                          onClick={() => selectSlaPolicyForEditing(policy.id)}
                          className={`w-full rounded border px-2 py-1 text-left text-xs ${
                            selectedSlaPolicyId === policy.id
                              ? "border-black bg-gray-100 text-black"
                              : "border-gray-200 bg-white text-gray-700"
                          }`}
                        >
                          {policy.name} (P{policy.priority}) {policy.is_active ? "(attiva)" : "(disattiva)"}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="md:col-span-2">
                    <p className="mb-2 text-xs text-gray-700">Modifica policy SLA</p>
                    <label className="mb-1 block text-xs font-semibold text-gray-700">
                      Nome policy
                    </label>
                    <input
                      className="mb-2 w-full rounded border p-2 text-black"
                      placeholder="Nome policy"
                      value={slaEditorName}
                      onChange={(e) => setSlaEditorName(e.target.value)}
                    />
                    <div className="mb-2 grid grid-cols-1 gap-2 md:grid-cols-3">
                      <div className="md:col-span-2">
                        <label className="mb-1 block text-xs font-semibold text-gray-700">
                          Priorita regola
                        </label>
                        <select
                          className="h-10 w-full rounded border px-2 text-black"
                          value={slaEditorPriority}
                          onChange={(e) => setSlaEditorPriority(e.target.value)}
                        >
                          <option value="10">Urgente (precedenza massima)</option>
                          <option value="30">Alta</option>
                          <option value="60">Media</option>
                          <option value="100">Bassa (fallback)</option>
                        </select>
                      </div>
                      <div className="md:col-span-1">
                        <label className="mb-1 block text-xs font-semibold text-gray-700">
                          Ore SLA
                        </label>
                        <input
                          className="h-10 w-full rounded border px-2 text-black"
                          placeholder="Ore SLA (es. 24)"
                          value={slaEditorHours}
                          onChange={(e) => setSlaEditorHours(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="mb-2 grid grid-cols-1 gap-2 md:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">
                          Categoria (filtro opzionale)
                        </label>
                        <select
                          className="w-full rounded border p-2 text-black"
                          value={slaEditorCategory}
                          onChange={(e) => setSlaEditorCategory(e.target.value)}
                        >
                          <option value="">Qualsiasi</option>
                          {activeCategories.map((item) => (
                            <option key={item.code} value={item.code}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">
                          Priorita ticket (filtro opzionale)
                        </label>
                        <select
                          className="w-full rounded border p-2 text-black"
                          value={slaEditorTicketPriority}
                          onChange={(e) => setSlaEditorTicketPriority(e.target.value)}
                        >
                          <option value="">Qualsiasi</option>
                          <option value="low">Bassa</option>
                          <option value="medium">Media</option>
                          <option value="high">Alta</option>
                          <option value="urgent">Urgente</option>
                        </select>
                      </div>
                    </div>
                    <div className="mb-2">
                      <label className="mb-1 block text-xs font-semibold text-gray-700">
                        Template automatico (opzionale)
                      </label>
                      <select
                        className="w-full rounded border p-2 text-black"
                        value={slaEditorTemplateId}
                        onChange={(e) => setSlaEditorTemplateId(e.target.value)}
                      >
                        <option value="">Nessun template</option>
                        {autoReplyTemplates.map((template) => (
                          <option key={template.id} value={String(template.id)}>
                            {(template.title || `Template #${template.id}`)}{" "}
                            {template.is_enabled ? "(attivo)" : "(disattivo)"}
                          </option>
                        ))}
                      </select>
                    </div>
                    <label className="mb-1 block text-xs font-semibold text-gray-700">
                      Giorni (1=Lun ... 7=Dom)
                    </label>
                    <input
                      className="mb-2 w-full rounded border p-2 text-black"
                      placeholder="Giorni (es. 1,2,3,4,5)"
                      value={slaEditorWeekdays}
                      onChange={(e) => setSlaEditorWeekdays(e.target.value)}
                    />
                    <div className="mb-2 grid grid-cols-1 gap-2 md:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">
                          Ora inizio
                        </label>
                        <input
                          className="w-full rounded border p-2 text-black"
                          placeholder="Ora inizio (HH:MM:SS)"
                          value={slaEditorStartTime}
                          onChange={(e) => setSlaEditorStartTime(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">
                          Ora fine
                        </label>
                        <input
                          className="w-full rounded border p-2 text-black"
                          placeholder="Ora fine (HH:MM:SS)"
                          value={slaEditorEndTime}
                          onChange={(e) => setSlaEditorEndTime(e.target.value)}
                        />
                      </div>
                    </div>
                    <label className="mb-2 flex items-center gap-2 text-sm text-black">
                      <input
                        type="checkbox"
                        checked={slaEditorEnabled}
                        onChange={(e) => setSlaEditorEnabled(e.target.checked)}
                      />
                      Policy attiva
                    </label>
                    <button
                      onClick={saveSlaPolicy}
                      disabled={slaPoliciesSaving}
                      className="rounded bg-black px-4 py-2 text-white disabled:opacity-60"
                    >
                      {slaPoliciesSaving ? "Salvataggio..." : "Salva policy SLA"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {role === "team_leader" && showTemplateManager && (
            <div className="mb-6 rounded border bg-gray-50 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-bold text-black">Gestione template</h2>
                <button
                  onClick={createNewTemplateDraft}
                  className="rounded border border-black bg-white px-3 py-1 text-sm text-black"
                >
                  + Nuovo template
                </button>
              </div>
              <p className="mb-3 text-xs text-gray-600">
                Template per risposte operatore, email apertura/chiusura ticket e notifiche fuori orario.
                Variabili: {"{{ticket_number}}"}, {"{{title}}"}, {"{{reply_body}}"}, {"{{ticket_url}}"}.
              </p>

              {autoReplyTemplateLoading ? (
                <p className="text-sm text-gray-600">Caricamento template...</p>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div className="rounded border bg-white p-2">
                    <p className="mb-2 text-xs font-bold text-gray-700">Template disponibili</p>
                    {autoReplyTemplates.length === 0 && (
                      <p className="text-xs text-gray-500">Nessun template salvato.</p>
                    )}
                    <div className="space-y-1">
                      {autoReplyTemplates.map((template) => (
                        <button
                          key={template.id}
                          onClick={() => selectTemplateForEditing(template.id)}
                          className={`w-full rounded border px-2 py-1 text-left text-xs ${
                            selectedTemplateId === template.id
                              ? "border-black bg-gray-100 text-black"
                              : "border-gray-200 bg-white text-gray-700"
                          }`}
                        >
                          {(template.title || `Template #${template.id}`)}{" "}
                          {template.is_enabled ? "(attivo)" : "(disattivo)"}
                          {template.purpose ? ` · ${template.purpose}` : ""}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="md:col-span-2">
                    <p className="mb-2 text-xs text-gray-700">Modifica template</p>
                    <input
                      className="mb-2 w-full rounded border p-2 text-black"
                      placeholder="Titolo template (es. Weekend)"
                      value={templateEditorTitle}
                      onChange={(e) => setTemplateEditorTitle(e.target.value)}
                    />
                    <label className="mb-2 block text-sm text-black">
                      <span className="mb-1 block font-semibold">Scopo template</span>
                      <select
                        className="w-full rounded border p-2 text-black"
                        value={templateEditorPurpose}
                        onChange={(e) => setTemplateEditorPurpose(e.target.value)}
                      >
                        <option value="compose">Risposta operatore (composer ticket)</option>
                        <option value="off_hours">Fuori orario (notifica in-app)</option>
                        <option value="ticket_open">Email conferma apertura ticket</option>
                        <option value="ticket_close">Email chiusura ticket</option>
                        <option value="user_reply">Email notifica risposta staff</option>
                      </select>
                    </label>
                    <label className="mb-2 flex items-center gap-2 text-sm text-black">
                      <input
                        type="checkbox"
                        checked={templateEditorEnabled}
                        onChange={(e) => setTemplateEditorEnabled(e.target.checked)}
                      />
                      Template attivo
                    </label>

                    <textarea
                      className="mb-3 w-full rounded border p-2 text-black"
                      rows={6}
                      value={templateEditorBody}
                      onChange={(e) => setTemplateEditorBody(e.target.value)}
                      placeholder="Inserisci il template della risposta automatica..."
                    />

                    <button
                      onClick={saveAutoReplyTemplate}
                    disabled={autoReplyTemplateSaving}
                      className="rounded bg-black px-4 py-2 text-white disabled:opacity-60"
                    >
                      {autoReplyTemplateSaving ? "Salvataggio..." : "Salva template"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {role === "team_leader" && showOperatorPerformance && (
            <div className="mb-6 rounded border bg-gray-50 p-4">
              <h2 className="mb-3 text-lg font-bold text-black">
                Dashboard performance operatori
              </h2>

              <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-5">
                <div className="rounded border bg-white p-3">
                  <p className="text-xs text-gray-500">Backlog aperto</p>
                  <p className="text-xl font-bold text-black">
                    {assignedTickets.length + inProgressTickets.length + waitingTickets.length}
                  </p>
                </div>
                <div className="rounded border bg-white p-3">
                  <p className="text-xs text-gray-500">Ticket fuori soglia SLA</p>
                  <p className="text-xl font-bold text-red-700">{atRiskTicketsCount}</p>
                </div>
                <div className="rounded border bg-white p-3">
                  <p className="text-xs text-gray-500">Tempo medio risoluzione team</p>
                  <p className="text-xl font-bold text-black">{formatHours(avgResolutionTeam)}</p>
                </div>
                <div className="rounded border bg-white p-3">
                  <p className="text-xs text-gray-500">Ticket chiusi (filtro attivo)</p>
                  <p className="text-xl font-bold text-black">{closedTickets.length}</p>
                </div>
                <div className="rounded border bg-white p-3">
                  <p className="text-xs text-gray-500">Operatori a rischio alto</p>
                  <p className="text-xl font-bold text-orange-700">{highRiskOperators}</p>
                </div>
              </div>

              <div className="mb-4 rounded border bg-white p-3">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-black">Interventi urgenti</h3>
                  <label className="flex items-center gap-2 text-xs text-gray-700">
                    <input
                      type="checkbox"
                      checked={showOnlyCriticalUrgent}
                      onChange={(e) => setShowOnlyCriticalUrgent(e.target.checked)}
                    />
                    Solo sopra 80% SLA
                  </label>
                </div>
                {urgentTicketsToShow.length === 0 ? (
                  <p className="text-xs text-gray-500">Nessun ticket urgente nel filtro attivo.</p>
                ) : (
                  <div className="space-y-2">
                    {urgentTicketsToShow.map((ticket) => (
                      <div
                        key={ticket.id}
                        className="flex items-center justify-between rounded border p-2 text-sm"
                      >
                        <div className="min-w-0 pr-2">
                          <p className="truncate font-semibold text-black">{ticket.title}</p>
                          <div className="mt-1 flex items-center gap-2">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-bold ${getUrgentRiskClass(
                                ticket.slaProgress
                              )}`}
                            >
                              {getUrgentRiskLabel(ticket.slaProgress)}
                            </span>
                            <p className="text-xs text-gray-600">
                              {ticket.status} - ETA SLA: {ticket.etaHours.toFixed(1)}h
                            </p>
                          </div>
                        </div>
                        <button
                          onClick={() => (window.location.href = `/ticket/${ticket.id}`)}
                          className="rounded bg-black px-3 py-1 text-xs text-white"
                        >
                          Apri
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-4">
                <label className="text-sm text-black">
                  Data inizio
                  <input
                    type="date"
                    className="mt-1 w-full rounded border p-2 text-black"
                    value={kpiStartDate}
                    onChange={(e) => setKpiStartDate(e.target.value)}
                  />
                </label>

                <label className="text-sm text-black">
                  Data fine
                  <input
                    type="date"
                    className="mt-1 w-full rounded border p-2 text-black"
                    value={kpiEndDate}
                    onChange={(e) => setKpiEndDate(e.target.value)}
                  />
                </label>

                <label className="text-sm text-black">
                  SLA fallback (ore)
                  <input
                    type="number"
                    min="1"
                    className="mt-1 w-full rounded border p-2 text-black"
                    value={slaHours}
                    onChange={(e) => setSlaHours(e.target.value)}
                  />
                </label>
              </div>

              {kpiLoading && (
                <p className="mb-2 text-sm text-gray-600">Calcolo KPI in corso...</p>
              )}

              {!kpiLoading && operatorPerformance.length === 0 && (
                <p className="mb-2 text-sm text-gray-600">
                  Nessun dato disponibile per il periodo selezionato.
                </p>
              )}

              {!kpiLoading && operatorPerformance.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full border text-sm text-black">
                    <thead className="bg-white">
                      <tr>
                        <th className="border px-2 py-2 text-left">Operatore</th>
                        <th className="border px-2 py-2 text-left">Chiusi</th>
                        <th className="border px-2 py-2 text-left">In lavorazione</th>
                        <th className="border px-2 py-2 text-left">Tempo medio risoluzione</th>
                        <th className="border px-2 py-2 text-left">Tempo medio presa in carico</th>
                        <th className="border px-2 py-2 text-left">Fuori SLA</th>
                        <th className="border px-2 py-2 text-left">Rischio SLA</th>
                      </tr>
                    </thead>
                    <tbody>
                      {operatorPerformance.map((row) => (
                        <tr key={row.operatorId} className="bg-white">
                          <td className="border px-2 py-2">{row.operatorName}</td>
                          <td className="border px-2 py-2">{row.closedCount}</td>
                          <td className="border px-2 py-2">{row.inProgressCount}</td>
                          <td className="border px-2 py-2">{formatHours(row.avgResolution)}</td>
                          <td className="border px-2 py-2">{formatHours(row.avgFirstTake)}</td>
                          <td className="border px-2 py-2">{row.slaBreaches}</td>
                          <td className="border px-2 py-2">
                            <span
                              className={`rounded px-2 py-1 text-xs font-bold ${getSlaRiskClass(
                                getSlaRiskLabel(row.breachRate ?? 0)
                              )}`}
                            >
                              {getSlaRiskLabel(row.breachRate ?? 0)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

        <div className="mb-6 space-y-6">
            <div>
            <button
              onClick={() => toggleSection("in_progress")}
              className="mb-2 flex w-full items-center justify-between text-left font-bold text-black"
            >
              <span>🟩 In lavorazione ({inProgressTickets.length})</span>
              <span>{collapsedSections.in_progress ? "Apri" : "Chiudi"}</span>
            </button>
              {!collapsedSections.in_progress && (
              <div className="space-y-2">
                {inProgressTickets.length === 0 && (
                  <p className="text-sm text-gray-500">Nessun ticket</p>
                )}

                {inProgressTickets.map((ticket) => (
                  <TicketCard
                    key={ticket.id}
                    ticket={ticket}
                    showAssignee={role === "team_leader"}
                    assigneeEmail={
                      ticket.assigned_to
                        ? assigneeNameById.get(ticket.assigned_to)
                        : null
                    }
                    openedByName={getOpenedByName(ticket)}
                    requesterCompany={getRequesterCompany(ticket)}
                    closedByName={closedInfoByTicketId[ticket.id]?.closedByName}
                    closedAt={closedInfoByTicketId[ticket.id]?.closedAt}
                    categories={categories}
                    caseTypes={caseTypes}
                  />
                ))}
              </div>
              )}
            </div>

            <div>
            <button
              onClick={() => toggleSection("assigned")}
              className="mb-2 flex w-full items-center justify-between text-left font-bold text-black"
            >
              <span>🟦 Da fare ({assignedTickets.length})</span>
              <span>{collapsedSections.assigned ? "Apri" : "Chiudi"}</span>
            </button>
              {!collapsedSections.assigned && (
              <div className="space-y-2">
                {assignedTickets.length === 0 && (
                  <p className="text-sm text-gray-500">Nessun ticket</p>
                )}

                {assignedTickets.map((ticket) => (
                  <TicketCard
                    key={ticket.id}
                    ticket={ticket}
                    showAssignee={role === "team_leader"}
                    assigneeEmail={
                      ticket.assigned_to
                        ? assigneeNameById.get(ticket.assigned_to)
                        : null
                    }
                    openedByName={getOpenedByName(ticket)}
                    requesterCompany={getRequesterCompany(ticket)}
                    closedByName={closedInfoByTicketId[ticket.id]?.closedByName}
                    closedAt={closedInfoByTicketId[ticket.id]?.closedAt}
                    categories={categories}
                    caseTypes={caseTypes}
                  />
                ))}
              </div>
              )}
            </div>

            <div>
            <button
              onClick={() => toggleSection("waiting")}
              className="mb-2 flex w-full items-center justify-between text-left font-bold text-black"
            >
              <span>🟨 In attesa ({waitingTickets.length})</span>
              <span>{collapsedSections.waiting ? "Apri" : "Chiudi"}</span>
            </button>
              {!collapsedSections.waiting && (
              <div className="space-y-2">
                {waitingTickets.length === 0 && (
                  <p className="text-sm text-gray-500">Nessun ticket</p>
                )}

                {waitingTickets.map((ticket) => (
                  <TicketCard
                    key={ticket.id}
                    ticket={ticket}
                    showAssignee={role === "team_leader"}
                    assigneeEmail={
                      ticket.assigned_to
                        ? assigneeNameById.get(ticket.assigned_to)
                        : null
                    }
                    openedByName={getOpenedByName(ticket)}
                    requesterCompany={getRequesterCompany(ticket)}
                    closedByName={closedInfoByTicketId[ticket.id]?.closedByName}
                    closedAt={closedInfoByTicketId[ticket.id]?.closedAt}
                    categories={categories}
                    caseTypes={caseTypes}
                  />
                ))}
              </div>
              )}
            </div>

            <div>
              <button
                onClick={() => toggleSection("unassigned")}
                className="mb-2 flex w-full items-center justify-between text-left font-bold text-black"
              >
                <span>⚪ Non assegnati ({unassignedTickets.length})</span>
                <span>{collapsedSections.unassigned ? "Apri" : "Chiudi"}</span>
              </button>
              {!collapsedSections.unassigned && (
              <div className="space-y-2">
                {unassignedTickets.length === 0 && (
                  <p className="text-sm text-gray-500">Nessun ticket</p>
                )}

                {unassignedTickets.map((ticket) => (
                  <TicketCard
                    key={ticket.id}
                    ticket={ticket}
                    showAssignee={role === "team_leader"}
                    assigneeEmail={
                      ticket.assigned_to
                        ? assigneeNameById.get(ticket.assigned_to)
                        : null
                    }
                    openedByName={getOpenedByName(ticket)}
                    requesterCompany={getRequesterCompany(ticket)}
                    closedByName={closedInfoByTicketId[ticket.id]?.closedByName}
                    closedAt={closedInfoByTicketId[ticket.id]?.closedAt}
                    categories={categories}
                    caseTypes={caseTypes}
                  />
                ))}
              </div>
              )}
            </div>

            <div>
              <button
                onClick={() => toggleSection("closed")}
                className="mb-2 flex w-full items-center justify-between text-left font-bold text-black"
              >
                <span>⚫ Chiusi ({closedTickets.length})</span>
                <span>{collapsedSections.closed ? "Apri" : "Chiudi"}</span>
              </button>
              {!collapsedSections.closed && (
              <div className="space-y-2">
                {closedTickets.length === 0 && (
                  <p className="text-sm text-gray-500">Nessun ticket</p>
                )}

                {closedTickets.map((ticket) => (
                  <TicketCard
                    key={ticket.id}
                    ticket={ticket}
                    showAssignee={role === "team_leader"}
                    assigneeEmail={
                      ticket.assigned_to
                        ? assigneeNameById.get(ticket.assigned_to)
                        : null
                    }
                    openedByName={getOpenedByName(ticket)}
                    requesterCompany={getRequesterCompany(ticket)}
                    closedByName={closedInfoByTicketId[ticket.id]?.closedByName}
                    closedAt={closedInfoByTicketId[ticket.id]?.closedAt}
                    categories={categories}
                    caseTypes={caseTypes}
                  />
                ))}
              </div>
              )}
            </div>

          </div>

                    
          <button onClick={logout} className="rounded bg-black px-4 py-2 text-white">
            Logout
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f4f7f6] p-4">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-lg">
        <div className="yocabe-gradient-bg px-6 py-10 text-center">
          <Image
            src="/logo-ticketing-auth.png"
            alt="Yocabè"
            width={400}
            height={100}
            className="mx-auto h-[72px] w-auto max-w-[min(100%,210px)] object-contain"
            priority
          />
          <p className="mt-4 text-xl font-semibold tracking-wide text-white">Ticketing</p>
        </div>

        <div className="p-6">
        <h1 className="mb-4 text-xl font-bold text-[#1a2e2b]">
          {authMode === "login" ? "Accedi" : "Registrati"}
        </h1>

        <div className="mb-4 flex gap-2">
          <button
            onClick={() => setAuthMode("login")}
            className={`w-1/2 rounded-lg border p-2 text-sm font-medium ${
              authMode === "login"
                ? "yocabe-btn-primary border-transparent"
                : "border-gray-200 bg-white text-[#1a2e2b]"
            }`}
          >
            Login
          </button>
          <button
            onClick={() => setAuthMode("signup")}
            className={`w-1/2 rounded-lg border p-2 text-sm font-medium ${
              authMode === "signup"
                ? "yocabe-btn-primary border-transparent"
                : "border-gray-200 bg-white text-[#1a2e2b]"
            }`}
          >
            Registrazione
          </button>
        </div>

        {authMode === "signup" && (
          <>
            <input
              className="mb-3 w-full rounded border p-2 text-black"
              placeholder="Nome"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
            />

            <input
              className="mb-3 w-full rounded border p-2 text-black"
              placeholder="Cognome"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
            />

            <input
              className="mb-3 w-full rounded border p-2 text-black"
              placeholder="Azienda"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
            />
          </>
        )}

        <input
          className="mb-3 w-full rounded border p-2 text-black"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />

        <input
          className="mb-4 w-full rounded border p-2 text-black"
          placeholder="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />

        {authMode === "login" && (
          <>
            <button
              onClick={signIn}
              className="yocabe-btn-primary mb-3 w-full rounded-lg p-2.5 font-medium"
            >
              Accedi
            </button>
            <button
              type="button"
              onClick={requestPasswordReset}
              className="w-full text-sm font-medium text-[#1a6b5c] underline"
            >
              Password dimenticata?
            </button>
          </>
        )}

        {authMode === "signup" && (
          <button
            onClick={signUp}
            className="yocabe-btn-primary w-full rounded-lg p-2.5 font-medium"
          >
            Registrati
          </button>
        )}

        {!user &&
          (pendingConfirmationEmail || (authMode === "signup" && email.trim())) && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            <p className="mb-2">
              {pendingConfirmationEmail ? (
                <>
                  In attesa di conferma per <strong>{pendingConfirmationEmail}</strong>. La prima email
                  parte subito alla registrazione: controlla anche spam prima di reinviare.
                </>
              ) : (
                <>
                  Non hai ricevuto l&apos;email di conferma per <strong>{email.trim()}</strong>?
                  Puoi richiederne una nuova.
                </>
              )}
            </p>
            <button
              type="button"
              onClick={resendConfirmationEmail}
              disabled={resendLoading || getResendCooldownSeconds(resendCooldownUntil) > 0}
              className="font-medium text-[#1a6b5c] underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60"
            >
              {resendLoading
                ? "Invio in corso..."
                : getResendCooldownSeconds(resendCooldownUntil) > 0
                  ? `Reinvia email di conferma (${getResendCooldownSeconds(resendCooldownUntil)}s)`
                  : "Reinvia email di conferma"}
            </button>
          </div>
        )}
        </div>
      </div>
    </main>
  );
}

function TicketCard({
  ticket,
  showAssignee,
  assigneeEmail,
  openedByName,
  requesterCompany,
  closedByName,
  closedAt,
  caseTypes,
  categories,
}: {
  ticket: any;
  showAssignee?: boolean;
  assigneeEmail?: string;
  openedByName?: string;
  requesterCompany?: string | null;
  closedByName?: string;
  closedAt?: string;
  caseTypes: TicketConfigItem[];
  categories: TicketConfigItem[];
}) {
  const parsed = parseTicketContent(ticket);
  const ticketNumberLabel = formatTicketNumber(ticket.ticket_number);
  return (
    <div
      className="cursor-pointer rounded border bg-white p-3 shadow-sm hover:bg-gray-50"
      onClick={() => (window.location.href = `/ticket/${ticket.id}`)}
    >
      <div className="flex flex-wrap items-center gap-2">
        {ticketNumberLabel ? (
          <span className="rounded bg-slate-900 px-2 py-0.5 text-xs font-bold text-white">
            {ticketNumberLabel}
          </span>
        ) : null}
        <p className="font-bold text-black">{parsed.cleanTitle}</p>
      </div>

      <p className="truncate text-sm text-gray-600">
        {parsed.preview}
      </p>

      {parsed.from && (
        <p className="mt-1 truncate text-xs text-gray-600">Mittente: {parsed.from}</p>
      )}
      {ticket.order_reference && (
        <p className="mt-1 truncate text-xs text-gray-600">
          Ordine: {ticket.order_reference}
        </p>
      )}

      {showAssignee && (
        <p className="mt-1 text-xs text-gray-600">
          Assegnato a: {assigneeEmail || "Nessuno"}
        </p>
      )}

      <p className="mt-1 text-xs text-gray-600">Aperto da: {openedByName || "N/D"}</p>
      {requesterCompany ? (
        <p className="mt-1 text-xs text-gray-600">Azienda: {requesterCompany}</p>
      ) : null}
      <p className="mt-1 text-xs text-gray-600">
        Aperto il: {ticket.created_at ? new Date(ticket.created_at).toLocaleString("it-IT") : "N/D"}
      </p>
      {ticket.status === "closed" && (
        <>
          <p className="mt-1 text-xs text-gray-600">Chiuso da: {closedByName || "N/D"}</p>
          <p className="mt-1 text-xs text-gray-600">
            Chiuso il: {closedAt ? new Date(closedAt).toLocaleString("it-IT") : "N/D"}
          </p>
        </>
      )}

      <div className="mt-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {ticket.case_type && (
            <span className="rounded bg-violet-100 px-2 py-1 text-xs font-semibold text-violet-700">
              {getCaseTypeLabelFromConfig(caseTypes, ticket.case_type)}
            </span>
          )}
          {parsed.channel === "email" && (
            <span className="rounded bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
              email
            </span>
          )}
          <span
            className={`rounded px-2 py-1 text-xs font-bold ${
              ticket.priority === "low"
                ? "bg-green-100 text-green-700"
                : ticket.priority === "medium"
                ? "bg-blue-100 text-blue-700"
                : ticket.priority === "high"
                ? "bg-orange-100 text-orange-700"
                : "bg-red-100 text-red-700"
            }`}
          >
            {ticket.priority}
          </span>
        </div>

        <span className="text-xs text-gray-400">
          {getCategoryLabel(categories, ticket.category)}
        </span>
      </div>
    </div>
  );
}