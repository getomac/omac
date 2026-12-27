-- A card a companion proposed without naming the item handed to it (#1913) is linked to that item, once: the rule of
-- packages/conversation/core/triage.ts (proposeCompanion) applied to the cards made before it. A companion card without
-- item, made within four hours of the delivery of exactly one item handed to its project and still without its card,
-- is the answer to that item (its first such card only); the item is prepared by its companion and leaves To do.
CREATE TEMP TABLE linked_1913 AS
  SELECT card.id AS card,
    (SELECT item.id FROM triage_items item WHERE item.handed_to = card.root AND item.state IN ('handed', 'back')
      AND item.delivered_at IS NOT NULL AND item.delivered_at <= card.created AND card.created < item.delivered_at + 4 * 3600) AS item,
    (SELECT COUNT(*) FROM triage_items item WHERE item.handed_to = card.root AND item.state IN ('handed', 'back')
      AND item.delivered_at IS NOT NULL AND item.delivered_at <= card.created AND card.created < item.delivered_at + 4 * 3600) AS candidates
  FROM agent_proposals card WHERE card.path = '' AND card.item_id IS NULL;
DELETE FROM linked_1913 WHERE candidates != 1;
DELETE FROM linked_1913 WHERE card != (SELECT MIN(other.card) FROM linked_1913 other WHERE other.item = linked_1913.item);
UPDATE agent_proposals SET item_id = (SELECT item FROM linked_1913 WHERE card = agent_proposals.id) WHERE id IN (SELECT card FROM linked_1913);
UPDATE triage_items SET verdict = 'decide', state = 'prepared', settled_by = 'companion', updated = unixepoch() WHERE id IN (SELECT item FROM linked_1913);
DROP TABLE linked_1913;
