import sys, time, threading
from unittest.mock import patch
sys.path.insert(0,sys.argv[1])
import control_broker as mod
vals=['RGZ21:НОВИ САД','KO:НОВИ САД II','N:НОВИ САД','АВАЛСКА','АВИЈАТИЧАРСКА','D:01.01.2026-31.10.2026','M:100-500','T:индустријски објекти и складишта','P:остали индустријски објекти']
single=vals
vals=single+['P:магацини и складишта - индустријски']
cases=[('default','chat',vals,35,80),('default','chat',single,35,35),
       ('default','chat',single+[single[-1]],35,35),('default','chat',single+['P:'],35,35),
       ('default','chat',single[:5]+['ДУНАВСКА']+single[5:],35,35),
       ('default','chat',single[:-1]+['X:друго',single[-1]],35,35),
       ('default','chat',['A','B'],35,35),('default','chat',vals[:4],35,35),('default',None,vals,35,35),('default','chat',vals,3,3),('other','chat',vals,35,35),(None,'chat',vals,35,35)]
for profile,session,values,timeout,expected in cases:
 b=mod.ControlBroker(command_timeout=timeout); s=mod.ControllerScope('user',profile,mod.BACKGROUND_SESSION if session else 'fg','controller','chrome','ws',frozenset({'browser_select',mod.SELECT_VALUES_CAPABILITY})); frames=[]; waits=[]
 def send(frame):
  p=frame['params'];frames.append(p);b.complete(p['command_id'],scope=s,ok=True,result={'ok':True})
 b.attach(s,send);start=time.time()*1000; wait=threading.Event.wait
 def observe(self,timeout=None):waits.append(timeout);return wait(self,timeout)
 with patch.object(threading.Event,'wait',observe):b.dispatch(s,action='browser_select',arguments={'tab_id':1,'ref':'@e43','values':values},background_session=session)
 assert len(frames)==1 and waits==[expected],waits
 assert frames[0]['arguments']['values']==values
 if expected==80:assert start+74999<=frames[0]['deadline_at']<=time.time()*1000+75001
 else:assert 'deadline_at' not in frames[0]
 print('PASS',session,len(values),expected)
