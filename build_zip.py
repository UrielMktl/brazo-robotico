import zipfile
files = ['index.html','styles.css','app.js','manifest.json','sw.js','brazo-robotico-offline.html','README.md']
z = zipfile.ZipFile('brazo-robotico-app.zip','w',zipfile.ZIP_DEFLATED)
for f in files:
    z.write(f)
# add firmware and libraries
import os
for root,_,fs in os.walk('firmware'):
    for f in fs:
        p=os.path.join(root,f); z.write(p)
for root,_,fs in os.walk('libraries'):
    for f in fs:
        p=os.path.join(root,f); z.write(p)
z.close()
print('done')
