CREATE OR REPLACE FUNCTION public.delete_association_roster_entry(p_roster_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_roster public.association_roster%ROWTYPE;
BEGIN
    -- Block inserts while checking, including finance rows associated by user_id.
    -- Acquire these before the roster row lock to avoid deadlocks with FK inserts.
    LOCK TABLE public.member_charges,
               public.payments,
               public.attendance_fines,
               public.meeting_attendance
        IN SHARE MODE;

    SELECT r.*
      INTO v_roster
      FROM public.association_roster AS r
     WHERE r.id = p_roster_id
     FOR UPDATE OF r;

    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0002',
            MESSAGE = 'ROSTER_NOT_FOUND';
    END IF;

    IF NOT public.is_group_president_or_admin(v_roster.group_id) THEN
        RAISE EXCEPTION USING
            ERRCODE = '42501',
            MESSAGE = 'ROSTER_DELETE_NOT_AUTHORIZED';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.member_charges AS c
         WHERE c.group_id = v_roster.group_id
           AND (
               c.roster_id = v_roster.id
               OR (
                   v_roster.linked_user_id IS NOT NULL
                   AND c.user_id = v_roster.linked_user_id
               )
           )
    ) OR EXISTS (
        SELECT 1
          FROM public.payments AS p
         WHERE p.group_id = v_roster.group_id
           AND (
               p.roster_id = v_roster.id
               OR (
                   v_roster.linked_user_id IS NOT NULL
                   AND p.user_id = v_roster.linked_user_id
               )
               OR EXISTS (
                   SELECT 1
                     FROM public.member_charges AS c
                    WHERE c.id = p.charge_id
                      AND c.group_id = v_roster.group_id
                      AND (
                          c.roster_id = v_roster.id
                          OR (
                              v_roster.linked_user_id IS NOT NULL
                              AND c.user_id = v_roster.linked_user_id
                          )
                      )
               )
           )
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = '23503',
            MESSAGE = 'ROSTER_HAS_FINANCIAL_RECORDS';
    END IF;

    IF EXISTS (
        SELECT 1
          FROM public.attendance_fines AS af
         WHERE af.group_id = v_roster.group_id
           AND (
               af.roster_id = v_roster.id
               OR (
                   v_roster.linked_user_id IS NOT NULL
                   AND af.user_id = v_roster.linked_user_id
               )
           )
    ) OR EXISTS (
        SELECT 1
          FROM public.meeting_attendance AS ma
          JOIN public.meetings AS m
            ON m.id = ma.meeting_id
         WHERE m.group_id = v_roster.group_id
           AND (
               ma.roster_id = v_roster.id
               OR (
                   v_roster.linked_user_id IS NOT NULL
                   AND ma.user_id = v_roster.linked_user_id
               )
           )
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = '23503',
            MESSAGE = 'ROSTER_HAS_ATTENDANCE_HISTORY';
    END IF;

    DELETE FROM public.association_roster
     WHERE id = v_roster.id;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_association_roster_entry(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_association_roster_entry(uuid) TO authenticated;

REVOKE DELETE ON TABLE public.association_roster FROM PUBLIC, anon, authenticated;
