-- Ported from EdZee db/migrations/0030_fee_collect_bills_checked.sql (17 Dec 2026),
-- the fee_collect part only.
--
-- One payment across several bills at the counter. The office ticks bills on
-- a student's fee page (or "Select all due") and takes one payment, split
-- oldest due first or by hand, with one receipt listing every bill
-- (src/components/fees/CounterPayment.tsx, planSpread in
-- src/lib/fees/engine/allocate.ts).
--
-- fee_collect already took a list of allocations, but trusted it: a bill of
-- another student or another session, a cancelled bill, or the same bill
-- twice went straight into fee_payment_allocations, and a bill could be paid
-- more than it owed. Now each listed bill must be the student's own, in the
-- payment's session, issued and not cancelled, and named once; and no bill
-- takes more than its balance, the rest becoming the student's credit as
-- before (refused when the school has overpayment switched off). Everything
-- else is EduBerry's live definition unchanged (fee_r3_actor_attribution.sql,
-- read with pg_get_functiondef on 17 Dec 2026); CREATE OR REPLACE keeps its
-- grants (authenticated only).
--
-- Left out, EdZee only: the offline slips' bill list (fee_offline_slips,
-- fee_offline_slip_submit / _receipt; EduBerry has no offline counter) and
-- EdZee's module gates. Safe to re-run.

CREATE OR REPLACE FUNCTION public.fee_collect(p_student uuid, p_year uuid, p_amount numeric, p_method text, p_allocations jsonb DEFAULT NULL::jsonb, p_paid_on date DEFAULT NULL::date, p_reference text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_instrument jsonb DEFAULT NULL::jsonb, p_status text DEFAULT NULL::text, p_actor uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_actor UUID := public.fee_actor(p_actor);
  v_rules JSONB := COALESCE(public.fee_setting('payment_rules', p_year), '{}'::JSONB);
  v_paid_on DATE := COALESCE(p_paid_on, CURRENT_DATE);
  v_status TEXT := COALESCE(p_status, 'verified');
  v_payment UUID; v_seq BIGINT; v_number TEXT; v_instrument UUID;
  v_left NUMERIC(12,2) := p_amount; v_take NUMERIC(12,2);
  v_alloc JSONB; v_inv RECORD; v_hash TEXT;
  v_backdays INT := COALESCE((v_rules ->> 'allow_backdated_days')::INT, 30);
  v_owed NUMERIC(12,2);
BEGIN
  IF NOT public.fee_requires('fees.collect') THEN
    RAISE EXCEPTION 'You do not have permission to take a payment';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'A payment must be for more than zero';
  END IF;
  IF v_paid_on < CURRENT_DATE THEN
    IF NOT public.fee_actor_can(v_actor, 'fees.collect.backdate') THEN
      RAISE EXCEPTION 'You do not have permission to backdate a payment';
    END IF;
    IF v_paid_on < CURRENT_DATE - v_backdays THEN
      RAISE EXCEPTION 'A payment cannot be dated more than % days back', v_backdays;
    END IF;
  END IF;
  IF v_paid_on > CURRENT_DATE THEN
    RAISE EXCEPTION 'A payment cannot be dated in the future';
  END IF;

  -- Several bills in one payment: every one must be this student's, in this
  -- session, live, and named once. The browser names the bills; the database
  -- decides whether they may be paid together.
  IF p_allocations IS NOT NULL AND jsonb_typeof(p_allocations) = 'array'
     AND jsonb_array_length(p_allocations) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_allocations) a
        LEFT JOIN public.fee_invoices i ON i.id = NULLIF(a ->> 'invoice_id', '')::UUID
       WHERE i.id IS NULL OR i.student_id <> p_student OR i.academic_year_id <> p_year) THEN
      RAISE EXCEPTION 'One of those bills is not this student''s, or is from another session'
        USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_allocations) a
        JOIN public.fee_invoices i ON i.id = (a ->> 'invoice_id')::UUID
       WHERE i.status IN ('cancelled', 'draft')) THEN
      RAISE EXCEPTION 'One of those bills is cancelled or not issued yet' USING ERRCODE = 'P0001';
    END IF;
    IF (SELECT count(*) <> count(DISTINCT a ->> 'invoice_id') FROM jsonb_array_elements(p_allocations) a) THEN
      RAISE EXCEPTION 'The same bill is listed twice in one payment' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_instrument IS NOT NULL AND p_instrument <> 'null'::JSONB THEN
    INSERT INTO public.fee_instruments (
      student_id, kind, number, bank, branch, account_holder, amount,
      instrument_date, is_postdated, present_on, created_by, timeline)
    VALUES (p_student, COALESCE(p_instrument ->> 'kind', 'cheque'),
      p_instrument ->> 'number', p_instrument ->> 'bank', p_instrument ->> 'branch',
      p_instrument ->> 'account_holder', p_amount,
      NULLIF(p_instrument ->> 'instrument_date', '')::DATE,
      COALESCE((p_instrument ->> 'is_postdated')::BOOLEAN, false),
      NULLIF(p_instrument ->> 'present_on', '')::DATE, v_actor,
      jsonb_build_array(jsonb_build_object('at', NOW(), 'to', 'received', 'by', v_actor)))
    RETURNING id INTO v_instrument;
    IF COALESCE((p_instrument ->> 'is_postdated')::BOOLEAN, false) THEN
      v_status := 'pending';
    END IF;
  END IF;

  SELECT seq, formatted INTO v_seq, v_number FROM public.fee_next_number('receipt', p_year);

  INSERT INTO public.fee_payments (
    student_id, academic_year_id, receipt_no, seq, paid_on, method, amount,
    reference, notes, instrument_id, status, collected_by, verified_by, verified_at)
  VALUES (p_student, p_year, v_number, v_seq, v_paid_on, p_method, p_amount,
    p_reference, p_notes, v_instrument, v_status, v_actor,
    CASE WHEN v_status = 'verified' THEN v_actor END,
    CASE WHEN v_status = 'verified' THEN NOW() END)
  RETURNING id INTO v_payment;

  IF p_allocations IS NOT NULL AND jsonb_array_length(p_allocations) > 0 THEN
    FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_allocations) LOOP
      -- Never more than the bill still owes; anything over becomes the
      -- student's credit below, as for an unallocated payment.
      SELECT GREATEST(balance, 0) INTO v_owed FROM public.fee_invoices
       WHERE id = (v_alloc ->> 'invoice_id')::UUID FOR UPDATE;
      v_take := LEAST((v_alloc ->> 'amount')::NUMERIC, v_left, v_owed);
      IF v_take > 0 THEN
        INSERT INTO public.fee_payment_allocations (payment_id, invoice_id, amount)
        VALUES (v_payment, (v_alloc ->> 'invoice_id')::UUID, v_take);
        v_left := v_left - v_take;
      END IF;
    END LOOP;
  ELSE
    FOR v_inv IN
      SELECT id, balance FROM public.fee_invoices
       WHERE student_id = p_student AND academic_year_id = p_year
         AND status IN ('pending','partly_paid','overdue') AND balance > 0
       ORDER BY CASE WHEN COALESCE(v_rules ->> 'allocation_order', 'oldest_due_first')
                          = 'newest_due_first' THEN due_date END DESC NULLS LAST,
                CASE WHEN COALESCE(v_rules ->> 'allocation_order', 'oldest_due_first')
                          <> 'newest_due_first' THEN due_date END ASC NULLS LAST,
                seq
    LOOP
      EXIT WHEN v_left <= 0;
      v_take := LEAST(v_inv.balance, v_left);
      IF v_take > 0 THEN
        INSERT INTO public.fee_payment_allocations (payment_id, invoice_id, amount)
        VALUES (v_payment, v_inv.id, v_take);
        v_left := v_left - v_take;
      END IF;
    END LOOP;
  END IF;

  IF v_left > 0 THEN
    IF NOT COALESCE((v_rules ->> 'allow_overpayment')::BOOLEAN, true) THEN
      RAISE EXCEPTION 'This payment is % more than is outstanding, and overpayment is switched off', v_left;
    END IF;
    INSERT INTO public.fee_credits (student_id, academic_year_id, source_payment_id, amount, note)
    VALUES (p_student, p_year, v_payment, v_left, 'Paid more than was outstanding');
  END IF;

  IF v_status = 'verified' THEN
    PERFORM public.fee_post_ledger(p_student, p_year, 'payment', 0, p_amount,
      'fee_payments', v_payment, format('Receipt %s (%s)', v_number, p_method), v_paid_on, v_actor);
  END IF;

  v_hash := public.fee_seal_receipt(v_payment);

  PERFORM public.fee_log('payment.collect', 'fee_payments', v_payment, p_student, p_year,
                         NULL, jsonb_build_object('receipt_no', v_number, 'method', p_method,
                                                  'status', v_status), NULL, p_amount, v_actor);

  RETURN jsonb_build_object('payment_id', v_payment, 'receipt_no', v_number, 'seq', v_seq,
    'status', v_status, 'receipt_hash', v_hash,
    'allocated', p_amount - v_left, 'credited', v_left, 'instrument_id', v_instrument);
END $$;

NOTIFY pgrst, 'reload schema';
