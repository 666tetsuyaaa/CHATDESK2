from django.db import transaction
from django.db.models import Count, Max, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, permissions, status as http_status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from config.query_params import office_param
from users.colleges import filter_by_college
from users.permissions import IsOfficeStaff, IsStudent

from .models import (
    CHATBOT_ANSWER_PREFIX,
    FOLLOW_UP_NOTE,
    STAFF_STEPPED_IN_NOTE,
    Ticket,
    TicketMessage,
    overdue_filter,
)
from .notifications import notify_staff_message, notify_ticket_answered
from .office_hours import office_hours_note
from .serializers import (
    TicketCreateSerializer,
    TicketFollowUpSerializer,
    TicketMessageCreateSerializer,
    TicketMessageSerializer,
    TicketSerializer,
    TicketUpdateSerializer,
)

UNASSIGNED = "unassigned"
# Waiting on staff: not answered yet, or the staff asked the student something.
OPEN_STATUSES = (Ticket.Status.PENDING, Ticket.Status.ACTIVE)


def annotate_message_info(qs):
    """message_count and last_staff_message_at for TicketSerializer, in the
    same query instead of one per ticket."""
    return qs.annotate(
        message_count=Count("messages"),
        last_staff_message_at=Max(
            "messages__created_at", filter=Q(messages__sender_role=TicketMessage.Sender.STAFF)
        ),
    ).order_by("-created_at", "-ticket_id")  # aggregation drops Meta.ordering


def visible_tickets(user):
    """Tickets this user may open: Super Admin all, Office Admin their
    office's, students their own."""
    qs = Ticket.objects.select_related("user", "office")
    if user.role == user.Role.SUPERADMIN:
        return qs
    if user.role == user.Role.OFFICE_ADMIN:
        if user.office_id is None:
            return qs.none()
        return qs.filter(office=user.office)
    return qs.filter(user=user)


def apply_ticket_filters(qs, params, allow_office_filter):
    """?status= (or ?status=open: pending + active, waiting on staff),
    ?category=, ?source=staff|ai, ?college=, ?overdue=true, ?search= (title,
    question or ticket code), ?ordering=oldest (first in, first out) and -
    for Super Admin only - ?office=<id> or ?office=unassigned."""
    status = params.get("status")
    if status == "open":
        qs = qs.filter(status__in=OPEN_STATUSES, is_ai_resolved=False)
    elif status:
        qs = qs.filter(status=status)
    if params.get("category"):
        qs = qs.filter(subject_category=params["category"])
    source = params.get("source")
    if source == "staff":
        qs = qs.filter(is_ai_resolved=False)
    elif source == "ai":
        qs = qs.filter(is_ai_resolved=True)
    qs = filter_by_college(qs, params.get("college"))
    office = office_param(params) if allow_office_filter else None
    if office:
        qs = qs.filter(office__isnull=True) if office == UNASSIGNED else qs.filter(office_id=office)
    if params.get("overdue") in ("true", "1"):
        qs = qs.filter(overdue_filter())
    search = params.get("search")
    if search:
        qs = qs.filter(
            Q(issue_description__icontains=search)
            | Q(title__icontains=search)
            | Q(ticket_code__icontains=search.strip())
        )
    if params.get("ordering") == "oldest":
        qs = qs.order_by("created_at", "ticket_id")
    return qs


class TicketListCreateView(generics.ListCreateAPIView):
    """
    GET  /api/v1/tickets/ - superadmin: all tickets. office_admin: tickets
                            routed to their own office only (?office= is
                            ignored). student: own tickets only. Filters:
                            see apply_ticket_filters. Paginated.
    POST /api/v1/tickets/ - student only, manual creation bypassing the AI.
    """

    def get_queryset(self):
        user = self.request.user
        qs = annotate_message_info(Ticket.objects.select_related("user", "office"))
        params = self.request.query_params

        if user.role == user.Role.SUPERADMIN:
            return apply_ticket_filters(qs, params, allow_office_filter=True)

        if user.role == user.Role.OFFICE_ADMIN:
            if user.office_id is None:
                return qs.none()
            return apply_ticket_filters(qs.filter(office=user.office), params, allow_office_filter=False)

        # Students always see only their own tickets - ownership is enforced
        # server-side, not trusted from the ?creator=me query param.
        own = qs.filter(user=user)
        source = params.get("source")
        if source == "staff":
            own = own.filter(is_ai_resolved=False)
        elif source == "ai":
            own = own.filter(is_ai_resolved=True)
        return own

    def get_serializer_class(self):
        return TicketCreateSerializer if self.request.method == "POST" else TicketSerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsStudent()]
        return [permissions.IsAuthenticated()]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        ticket = serializer.save()
        return Response(TicketSerializer(ticket).data, status=http_status.HTTP_201_CREATED)


class TicketCountsView(APIView):
    """GET /api/v1/tickets/counts/ - superadmin or office_admin. The Tickets
    page's tile numbers in one request (it used to fetch five ticket lists
    just to read their counts): open (waiting on staff: pending + active),
    all_resolved (by staff or ChatDesk), staff tickets (all, pending,
    resolved), ChatDesk answers, and overdue. Same office scoping as the list."""

    permission_classes = [IsOfficeStaff]

    def get(self, request):
        staff = Q(is_ai_resolved=False)
        counts = visible_tickets(request.user).aggregate(
            staff=Count("pk", filter=staff),
            pending=Count("pk", filter=staff & Q(status=Ticket.Status.PENDING)),
            resolved=Count("pk", filter=staff & Q(status=Ticket.Status.RESOLVED)),
            ai=Count("pk", filter=Q(is_ai_resolved=True)),
            overdue=Count("pk", filter=overdue_filter()),
            open=Count("pk", filter=staff & Q(status__in=OPEN_STATUSES)),
            all_resolved=Count("pk", filter=Q(status=Ticket.Status.RESOLVED)),
        )
        return Response(counts)


class TicketDetailView(generics.RetrieveUpdateAPIView):
    """
    GET   /api/v1/tickets/{ticket_id}/ - all roles; students restricted to
          their own, office_admin restricted to their office's tickets.
    PATCH /api/v1/tickets/{ticket_id}/ - superadmin or office_admin. An
          office_admin can update status/resolution but can't reroute a
          ticket to a different office - see perform_update below. Marking
          a ticket resolved emails the student the answer.
    """

    lookup_url_kwarg = "ticket_id"

    def get_queryset(self):
        qs = visible_tickets(self.request.user)
        return annotate_message_info(qs) if self.request.method == "GET" else qs

    def get_serializer_class(self):
        return TicketUpdateSerializer if self.request.method == "PATCH" else TicketSerializer

    def get_permissions(self):
        if self.request.method == "PATCH":
            return [IsOfficeStaff()]
        return [permissions.IsAuthenticated()]

    def perform_update(self, serializer):
        user = self.request.user
        ticket = self.get_object()
        if user.role == user.Role.OFFICE_ADMIN:
            serializer.validated_data.pop("office", None)
        extra = {}
        changes_answer = {"status", "resolution"} & serializer.validated_data.keys()
        if ticket.is_ai_resolved and changes_answer:
            # Staff stepped in on a chatbot-answered ticket - it's theirs now.
            extra["is_ai_resolved"] = False
        new_status = serializer.validated_data.get("status")
        newly_answered = new_status == Ticket.Status.RESOLVED and ticket.status != Ticket.Status.RESOLVED
        if new_status == Ticket.Status.RESOLVED:
            if ticket.resolved_by_id is None:
                extra["resolved_by"] = self.request.user
            extra["resolved_at"] = timezone.now()
        else:
            if new_status and ticket.status == Ticket.Status.RESOLVED:
                # Reopened: no longer resolved, and whoever answers it next
                # is recorded as the resolver.
                extra["resolved_at"] = None
                extra["resolved_by"] = None
            if new_status == Ticket.Status.PENDING and ticket.status != Ticket.Status.PENDING:
                # Back in the staff queue: the overdue clock starts again.
                extra["waiting_since"] = timezone.now()
        updated = serializer.save(**extra)
        if newly_answered:
            notify_ticket_answered(updated)

    def update(self, request, *args, **kwargs):
        super().update(request, *args, **kwargs)
        ticket = annotate_message_info(visible_tickets(request.user)).get(ticket_id=kwargs["ticket_id"])
        return Response(TicketSerializer(ticket).data)


class TicketFollowUpView(APIView):
    """POST /api/v1/tickets/{ticket_id}/follow-up/ - student, own tickets.
    "I still need help" on a chatbot-answered ticket: reopens it as pending
    for staff, keeping the same ticket code, with the chatbot's answer moved
    into the conversation so staff see what the student already got."""

    permission_classes = [IsStudent]

    def post(self, request, ticket_id):
        serializer = TicketFollowUpSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        message = serializer.validated_data.get("message", "").strip()

        with transaction.atomic():
            ticket = get_object_or_404(
                Ticket.objects.select_for_update(), ticket_id=ticket_id, user=request.user
            )
            if not ticket.is_ai_resolved:
                return Response(
                    {
                        "error": "validation_error",
                        "message": "This ticket is already with the office staff.",
                        "details": {},
                    },
                    status=http_status.HTTP_400_BAD_REQUEST,
                )
            context_lines = [ticket.conversation_context] if ticket.conversation_context else []
            context_lines.append(f"{CHATBOT_ANSWER_PREFIX}{ticket.resolution or ''}")
            context_lines.append(FOLLOW_UP_NOTE)
            if message:
                context_lines.append(f"Student: {message}")
            ticket.conversation_context = "\n".join(context_lines)
            ticket.status = Ticket.Status.PENDING
            ticket.is_ai_resolved = False
            ticket.resolution = None
            ticket.resolved_at = None
            ticket.resolved_by = None
            ticket.reopened_at = timezone.now()
            ticket.waiting_since = ticket.reopened_at
            ticket.save()

        # office_hours_note: when staff will likely reply, if the offices are
        # closed right now (null during office hours). The chat shows it.
        return Response(
            {**TicketSerializer(ticket).data, "office_hours_note": office_hours_note()},
            status=http_status.HTTP_200_OK,
        )


def take_over_ai_ticket(ticket):
    """Staff messaged the student on a chatbot-answered ticket: it becomes a
    staff ticket that is open ("active", waiting on the student), not one
    staff resolved instantly. Same as a follow-up request: the chatbot's
    answer moves into the conversation and staff time starts now."""
    context_lines = [ticket.conversation_context] if ticket.conversation_context else []
    context_lines.append(f"{CHATBOT_ANSWER_PREFIX}{ticket.resolution or ''}")
    context_lines.append(STAFF_STEPPED_IN_NOTE)
    ticket.conversation_context = "\n".join(context_lines)
    ticket.is_ai_resolved = False
    ticket.status = Ticket.Status.ACTIVE
    ticket.resolution = None
    ticket.resolved_at = None
    ticket.resolved_by = None
    ticket.reopened_at = timezone.now()
    ticket.save()


class TicketMessageListCreateView(APIView):
    """
    GET  /api/v1/tickets/{ticket_id}/messages/ - the ticket's conversation,
         oldest first. Same access as the ticket itself.
    POST /api/v1/tickets/{ticket_id}/messages/ - {"body": "..."}.
         Staff message: a pending or chatbot-answered ticket becomes
         "active" (waiting on the student) and the student is emailed. Student message: the ticket
         goes back to "pending" for staff, reopening it if it was resolved.
         Students can't message a chatbot-answered ticket; they use
         follow-up first.
    """

    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "ticket_messages"

    def get_throttles(self):
        return super().get_throttles() if self.request.method == "POST" else []

    def get(self, request, ticket_id):
        ticket = get_object_or_404(visible_tickets(request.user), ticket_id=ticket_id)
        messages = ticket.messages.select_related("sender", "ticket__user", "ticket__office")
        return Response(TicketMessageSerializer(messages, many=True, context={"viewer": request.user}).data)

    def post(self, request, ticket_id):
        serializer = TicketMessageCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = request.user
        is_student = user.role == user.Role.STUDENT

        with transaction.atomic():
            ticket = get_object_or_404(
                visible_tickets(user).select_for_update(of=("self",)), ticket_id=ticket_id
            )
            if is_student and ticket.is_ai_resolved:
                return Response(
                    {
                        "error": "validation_error",
                        "message": 'Tap "I still need help" to send this ticket to staff first.',
                        "details": {},
                    },
                    status=http_status.HTTP_400_BAD_REQUEST,
                )
            message = TicketMessage.objects.create(
                ticket=ticket,
                sender=user,
                sender_role=TicketMessage.Sender.STUDENT if is_student else TicketMessage.Sender.STAFF,
                body=serializer.validated_data["body"],
            )
            if is_student:
                if ticket.status != Ticket.Status.PENDING:
                    # Waiting on staff again. A ticket that's already pending
                    # keeps its place (and overdue clock) in the queue.
                    ticket.status = Ticket.Status.PENDING
                    ticket.waiting_since = timezone.now()
                    ticket.resolved_at = None
                    ticket.resolved_by = None
                    ticket.save(update_fields=["status", "waiting_since", "resolved_at", "resolved_by"])
            else:
                if ticket.is_ai_resolved:
                    take_over_ai_ticket(ticket)
                elif ticket.status == Ticket.Status.PENDING:
                    ticket.status = Ticket.Status.ACTIVE
                    ticket.save(update_fields=["status"])
                notify_staff_message(ticket, message)

        data = TicketMessageSerializer(message, context={"viewer": user}).data
        return Response(data, status=http_status.HTTP_201_CREATED)
