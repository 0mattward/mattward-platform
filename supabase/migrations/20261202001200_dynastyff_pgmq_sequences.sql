-- dynastyff queue sequences (SPEC D9, §6; PLAYBOOK T2.3). The queue grants (20261202000500) give dynastyff_app usage and select
-- on the two queues' msg_id sequences only. This migration does not rely on that earlier statement: it takes usage and select
-- on every sequence of the pgmq schema back from dynastyff_app, then grants the two queue sequences again. A queue created
-- later therefore gives dynastyff_app nothing (the pgTAP test checks it with a probe queue).

revoke usage, select on all sequences in schema pgmq from dynastyff_app;
grant usage, select on sequence pgmq.q_dynastyff_sync_msg_id_seq, pgmq.q_dynastyff_values_msg_id_seq to dynastyff_app;
