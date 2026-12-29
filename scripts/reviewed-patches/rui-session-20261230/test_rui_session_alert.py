import unittest,tempfile,time,sqlite3,json,uuid
from pathlib import Path
from unittest.mock import Mock
from rui_lifecycle import session_warning
from rui_performance import packet

class SessionAlertTests(unittest.TestCase):
    def setUp(self):
        box=tempfile.TemporaryDirectory()
        self.addCleanup(box.cleanup)
        self.root=Path(box.name)
        self.queue=self.root/'reports'
        self.queue.mkdir()
        (self.root/'config').mkdir()
        self.key='c'*64
        self.config={'actorId':str(uuid.uuid4()),'channelName':'키츠노드-자동입찰','channelId':'CTEST','programSessionHost':str(self.queue/'host.json')}
        self.path=self.queue/'session-alert.json'
        self.now=time.time()
        self.signal={'version':1,'eventId':str(uuid.uuid4()),'occurredAt':int(self.now*1000)-1500,'reason':'refresh_failed','state':'pending','observedAt':int(self.now*1000)}
        self.slack=Mock()
        self.slack.chat_postMessage.return_value={'ok':True,'channel':'CTEST','ts':'1.01'}
        self.db=sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.bridge={'version':1,'actorId':self.config['actorId'],'queueRoot':str(self.queue),'key':self.key}
    def run_once(self,**fields):
        (self.root/'config/rui-performance-bridge.json').write_text(json.dumps(self.bridge))
        self.path.write_text(packet(self.key,{**self.signal,**fields}),encoding='utf8')
        return session_warning(self.db,self.root,self.config,self.slack,self.now)
    def test_once(self):
        self.assertEqual(self.run_once(),'sent')
        self.assertEqual(self.run_once(state='restored'),'sent')
        self.slack.chat_postMessage.assert_called_once()
        sent=self.slack.chat_postMessage.call_args.kwargs
        self.assertEqual(sent['channel'],'CTEST')
        self.assertNotIn(self.config['actorId'],sent['text'])
        self.assertEqual(self.run_once(eventId=str(uuid.uuid4()),state='restored'),'sent')
        self.assertEqual(self.slack.chat_postMessage.call_count,2)
    def test_ambiguous(self):
        self.slack.chat_postMessage.side_effect=TimeoutError
        self.assertEqual(self.run_once(),'uncertain')
        self.assertEqual(self.run_once(),'uncertain')
        self.slack.chat_postMessage.assert_called_once()
    def test_invalid(self):
        self.assertEqual(self.run_once(reason='logout'),'unverified')
        self.assertEqual(self.run_once(occurredAt=1),'expired')
        self.assertEqual(self.run_once(unknown='invalid'),'unverified')
        self.bridge['key']='f'*64
        with self.assertRaises(ValueError):self.run_once()
        self.slack.chat_postMessage.assert_not_called()
    def test_no_signal(self):
        self.assertEqual(session_warning(self.db,self.root,self.config,self.slack,self.now),'ready')
        self.config['channelName']='another'
        self.assertEqual(self.run_once(),'disabled')
        self.slack.chat_postMessage.assert_not_called()
