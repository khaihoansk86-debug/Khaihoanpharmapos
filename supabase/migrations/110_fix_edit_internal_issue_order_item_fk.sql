-- Fix FK violation (order_items_source_order_item_id_fkey) when removing a line
-- from an internal issue document whose linked zero-revenue POS order_item was
-- previously referenced by a cancelled return order_item.

CREATE OR REPLACE FUNCTION public.edit_internal_issue_document_atomic(
    p_document_id UUID,
    p_reason TEXT,
    p_lines JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_doc RECORD;
    v_item RECORD;
    v_line JSONB;
    v_batch RECORD;
    v_order RECORD;
    v_order_item RECORD;
    v_cashbook RECORD;
    v_reason TEXT := btrim(COALESCE(p_reason, ''));
    v_linked_order_id_text TEXT;
    v_linked_order_id UUID;
    v_linked_order_synced BOOLEAN := FALSE;
    v_old_qty NUMERIC;
    v_new_qty NUMERIC;
    v_old_cost NUMERIC;
    v_new_cost NUMERIC;
    v_removed BOOLEAN;
    v_stock_delta NUMERIC;
    v_new_stock INTEGER;
    v_remaining_count INTEGER := 0;
    v_removed_count INTEGER := 0;
    v_modified_count INTEGER := 0;
    v_new_total_cost NUMERIC := 0;
    v_updated_note TEXT;
    v_has_changes BOOLEAN := FALSE;
    v_has_active_child_ref BOOLEAN := FALSE;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.get_current_employee_profile()) THEN
        RAISE EXCEPTION 'Active employee authentication required' USING ERRCODE = '42501';
    END IF;

    IF p_document_id IS NULL THEN
        RAISE EXCEPTION 'p_document_id is required';
    END IF;

    IF v_reason = '' THEN
        RAISE EXCEPTION 'Lý do sửa phiếu không được để trống';
    END IF;

    IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
        RAISE EXCEPTION 'Danh sách dòng hàng cần sửa không hợp lệ';
    END IF;

    SELECT id, document_code, document_type, status, note
    INTO v_doc
    FROM public.inventory_documents
    WHERE id = p_document_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Không tìm thấy phiếu kho cần sửa';
    END IF;

    IF v_doc.document_type <> 'internal_use' THEN
        RAISE EXCEPTION 'Chỉ hỗ trợ sửa phiếu xuất nội bộ (internal_use)';
    END IF;

    IF v_doc.status <> 'confirmed' THEN
        RAISE EXCEPTION 'Chỉ có thể sửa phiếu xuất đang ở trạng thái đã xác nhận';
    END IF;

    v_linked_order_id_text := substring(COALESCE(v_doc.note, '') FROM '\[POS_ORDER:([0-9a-fA-F-]{36})\]');
    IF v_linked_order_id_text IS NOT NULL AND v_linked_order_id_text <> '' THEN
        v_linked_order_id := v_linked_order_id_text::UUID;
        SELECT id, status, order_type
        INTO v_order
        FROM public.orders
        WHERE id = v_linked_order_id
        FOR UPDATE;

        IF NOT FOUND OR v_order.status = 'cancelled' THEN
            v_linked_order_id := NULL;
        END IF;
    END IF;

    FOR v_item IN
        SELECT id, line_no, product_id, batch_id, batch_number, expiry_date,
               quantity_base, cost_price, reason, note, product_name, product_code
        FROM public.inventory_document_items
        WHERE document_id = p_document_id
        ORDER BY line_no ASC, id ASC
        FOR UPDATE
    LOOP
        SELECT elem
        INTO v_line
        FROM jsonb_array_elements(p_lines) AS elem
        WHERE (elem->>'item_id')::UUID = v_item.id
        LIMIT 1;

        IF v_line IS NULL THEN
            v_remaining_count := v_remaining_count + 1;
            v_new_total_cost := v_new_total_cost + (ABS(COALESCE(v_item.quantity_base, 0)) * COALESCE(v_item.cost_price, 0));
            CONTINUE;
        END IF;

        v_old_qty := ABS(COALESCE(v_item.quantity_base, 0));
        v_old_cost := COALESCE(v_item.cost_price, 0);
        v_removed := COALESCE((v_line->>'removed')::BOOLEAN, FALSE);

        IF v_removed THEN
            v_has_changes := TRUE;
            v_removed_count := v_removed_count + 1;

            IF v_item.batch_id IS NOT NULL AND v_old_qty > 0 THEN
                SELECT id, stock_quantity
                INTO v_batch
                FROM public.product_batches
                WHERE id = v_item.batch_id
                FOR UPDATE;

                IF FOUND THEN
                    v_new_stock := COALESCE(v_batch.stock_quantity, 0) + ROUND(v_old_qty)::INTEGER;
                    UPDATE public.product_batches
                    SET stock_quantity = v_new_stock,
                        is_tracked = TRUE
                    WHERE id = v_item.batch_id;
                END IF;
            END IF;

            IF v_item.product_id IS NOT NULL AND v_item.batch_id IS NOT NULL AND v_old_qty > 0 THEN
                INSERT INTO public.inventory_movements (
                    document_id,
                    product_id,
                    batch_id,
                    movement_type,
                    quantity_base,
                    cost_price,
                    reason,
                    note,
                    product_name,
                    product_code,
                    batch_number
                ) VALUES (
                    p_document_id,
                    v_item.product_id,
                    v_item.batch_id,
                    'internal_use',
                    v_old_qty,
                    v_old_cost,
                    COALESCE(v_item.reason, 'edit_issue'),
                    format('[SỬA PHIẾU %s - BỎ DÒNG] %s', v_doc.document_code, v_reason),
                    v_item.product_name,
                    v_item.product_code,
                    v_item.batch_number
                );
            END IF;

            DELETE FROM public.inventory_document_items
            WHERE id = v_item.id
              AND document_id = p_document_id;

            IF v_linked_order_id IS NOT NULL AND v_item.product_id IS NOT NULL THEN
                SELECT id, unit_price, total_price
                INTO v_order_item
                FROM public.order_items
                WHERE order_id = v_linked_order_id
                  AND product_id = v_item.product_id
                  AND (batch_id = v_item.batch_id OR batch_id IS NULL)
                  AND COALESCE(unit_price, 0) = 0
                  AND COALESCE(total_price, 0) = 0
                ORDER BY id ASC
                LIMIT 1
                FOR UPDATE;

                IF FOUND THEN
                    -- Detach any cancelled return order_items pointing to this source_order_item_id
                    UPDATE public.order_items
                    SET source_order_item_id = NULL
                    WHERE source_order_item_id = v_order_item.id
                      AND order_id IN (
                          SELECT id FROM public.orders WHERE status = 'cancelled'
                      );

                    SELECT EXISTS (
                        SELECT 1
                        FROM public.order_items
                        WHERE source_order_item_id = v_order_item.id
                           OR parent_order_item_id = v_order_item.id
                    ) INTO v_has_active_child_ref;

                    IF NOT v_has_active_child_ref THEN
                        DELETE FROM public.order_items
                        WHERE id = v_order_item.id
                          AND order_id = v_linked_order_id;
                    ELSE
                        UPDATE public.order_items
                        SET quantity = 0,
                            cost_price_snapshot = 0
                        WHERE id = v_order_item.id
                          AND order_id = v_linked_order_id;
                    END IF;

                    v_linked_order_synced := TRUE;
                END IF;
            END IF;

            CONTINUE;
        END IF;

        v_new_qty := COALESCE((v_line->>'quantity')::NUMERIC, v_old_qty);
        v_new_cost := COALESCE((v_line->>'cost_price')::NUMERIC, v_old_cost);

        IF v_new_qty <= 0 THEN
            RAISE EXCEPTION 'Số lượng xuất phải lớn hơn 0 (dòng %)', COALESCE(v_item.product_name, v_item.id::TEXT);
        END IF;

        IF v_new_cost < 0 THEN
            RAISE EXCEPTION 'Giá vốn không được âm (dòng %)', COALESCE(v_item.product_name, v_item.id::TEXT);
        END IF;

        v_remaining_count := v_remaining_count + 1;
        v_new_total_cost := v_new_total_cost + (v_new_qty * v_new_cost);

        IF v_new_qty <> v_old_qty OR v_new_cost <> v_old_cost THEN
            v_has_changes := TRUE;
            v_modified_count := v_modified_count + 1;
            v_stock_delta := v_old_qty - v_new_qty;

            IF v_stock_delta <> 0 AND v_item.batch_id IS NOT NULL THEN
                SELECT id, stock_quantity
                INTO v_batch
                FROM public.product_batches
                WHERE id = v_item.batch_id
                FOR UPDATE;

                IF NOT FOUND THEN
                    RAISE EXCEPTION 'Không tìm thấy lô hàng để điều chỉnh tồn kho';
                END IF;

                v_new_stock := COALESCE(v_batch.stock_quantity, 0) + ROUND(v_stock_delta)::INTEGER;
                IF v_new_stock < 0 THEN
                    RAISE EXCEPTION 'Lô % không đủ tồn kho để tăng số lượng xuất (cần thêm %, còn %)',
                        COALESCE(v_item.batch_number, ''),
                        ABS(v_stock_delta),
                        COALESCE(v_batch.stock_quantity, 0);
                END IF;

                UPDATE public.product_batches
                SET stock_quantity = v_new_stock,
                    is_tracked = (v_new_stock > 0)
                WHERE id = v_item.batch_id;

                IF v_item.product_id IS NOT NULL THEN
                    INSERT INTO public.inventory_movements (
                        document_id,
                        product_id,
                        batch_id,
                        movement_type,
                        quantity_base,
                        cost_price,
                        reason,
                        note,
                        product_name,
                        product_code,
                        batch_number
                    ) VALUES (
                        p_document_id,
                        v_item.product_id,
                        v_item.batch_id,
                        'internal_use',
                        v_stock_delta,
                        v_new_cost,
                        COALESCE(v_item.reason, 'edit_issue'),
                        format('[SỬA PHIẾU %s - ĐỔI SL %s->%s] %s', v_doc.document_code, v_old_qty, v_new_qty, v_reason),
                        v_item.product_name,
                        v_item.product_code,
                        v_item.batch_number
                    );
                END IF;
            END IF;

            UPDATE public.inventory_document_items
            SET quantity_base = -v_new_qty,
                cost_price = v_new_cost
            WHERE id = v_item.id
              AND document_id = p_document_id;

            IF v_linked_order_id IS NOT NULL AND v_item.product_id IS NOT NULL THEN
                SELECT id, unit_price, total_price
                INTO v_order_item
                FROM public.order_items
                WHERE order_id = v_linked_order_id
                  AND product_id = v_item.product_id
                  AND (batch_id = v_item.batch_id OR batch_id IS NULL)
                ORDER BY id ASC
                LIMIT 1
                FOR UPDATE;

                IF FOUND THEN
                    IF COALESCE(v_order_item.unit_price, 0) = 0 AND COALESCE(v_order_item.total_price, 0) = 0 THEN
                        UPDATE public.order_items
                        SET quantity = ROUND(v_new_qty)::INTEGER,
                            cost_price_snapshot = v_new_cost
                        WHERE id = v_order_item.id
                          AND order_id = v_linked_order_id;
                    ELSE
                        UPDATE public.order_items
                        SET cost_price_snapshot = v_new_cost
                        WHERE id = v_order_item.id
                          AND order_id = v_linked_order_id;
                    END IF;
                    v_linked_order_synced := TRUE;
                END IF;
            END IF;
        END IF;
    END LOOP;

    IF v_remaining_count <= 0 THEN
        RAISE EXCEPTION 'Không thể bỏ hết tất cả dòng hàng. Nếu muốn hủy toàn bộ phiếu, hãy dùng nút Hủy.';
    END IF;

    IF NOT v_has_changes THEN
        RAISE EXCEPTION 'Chưa có thay đổi nào trên phiếu xuất để lưu';
    END IF;

    v_updated_note := btrim(concat_ws(' ', NULLIF(btrim(COALESCE(v_doc.note, '')), ''), format('[ĐÃ SỬA PHIẾU: %s]', v_reason)));

    UPDATE public.inventory_documents
    SET note = v_updated_note,
        updated_at = NOW()
    WHERE id = p_document_id;

    SELECT id, description
    INTO v_cashbook
    FROM public.cashbook_transactions
    WHERE ref_type = 'manual'
      AND ref_id = p_document_id
      AND category = 'Xuất tiêu hao nội bộ'
      AND status <> 'cancelled'
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
        UPDATE public.cashbook_transactions
        SET amount = GREATEST(0, v_new_total_cost),
            description = btrim(concat_ws(' ', NULLIF(btrim(COALESCE(v_cashbook.description, '')), ''), format('[ĐÃ SỬA PHIẾU: %s]', v_reason))),
            updated_at = NOW()
        WHERE id = v_cashbook.id;
    END IF;

    RETURN jsonb_build_object(
        'document_id', p_document_id,
        'document_code', v_doc.document_code,
        'remaining_items', v_remaining_count,
        'removed_items', v_removed_count,
        'modified_items', v_modified_count,
        'new_total_cost', v_new_total_cost,
        'linked_order_synced', v_linked_order_synced
    );
END;
$$;

REVOKE ALL ON FUNCTION public.edit_internal_issue_document_atomic(UUID, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_internal_issue_document_atomic(UUID, TEXT, JSONB) TO authenticated;
